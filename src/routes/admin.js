const express = require('express');
const db = require('../db');
const config = require('../config');
const { signToken, requireAdmin, hashPassword } = require('../lib/auth');
const { sendToTelegramUsername } = require('../lib/notify');

const router = express.Router();

function validQuestion(question) {
  return question &&
    typeof question.text === 'string' && question.text.trim().length > 0 &&
    typeof question.a === 'string' && question.a.trim().length > 0 &&
    typeof question.b === 'string' && question.b.trim().length > 0 &&
    typeof question.c === 'string' && question.c.trim().length > 0 &&
    typeof question.d === 'string' && question.d.trim().length > 0 &&
    typeof question.correct === 'string' &&
    ['A', 'B', 'C', 'D'].includes(question.correct.toUpperCase()) &&
    typeof question.explanation === 'string';
}

function packagePayload(body) {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const department = typeof body?.department === 'string' ? body.department.trim() : '';
  const subject = typeof body?.subject === 'string' ? body.subject.trim() : '';
  const price = Number(body?.price);
  const duration = Number(body?.duration);
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const document = typeof body?.document === 'string' ? body.document.trim() : '';
  const questions = Array.isArray(body?.questions) ? body.questions : [];

  if (title.length < 3 || department.length < 2) {
    return { error: 'Title and department are required.' };
  }
  if (!Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(duration) || duration < 1) {
    return { error: 'Price and duration must be valid positive numbers.' };
  }
  if (!questions.length || !questions.every(validQuestion)) {
    return { error: 'Add at least one valid question with four options and a correct answer.' };
  }
  return { value: { title, department, subject, price, duration, description, document, questions } };
}

function savePackage(payload, examId) {
  db.exec('BEGIN');
  try {
    let id = examId;
    if (examId) {
      db.prepare(
        'UPDATE exams SET title=?, department=?, subject=?, price=?, duration=?, description=?, document=? WHERE id=?'
      ).run(
        payload.title, payload.department, payload.subject, payload.price, payload.duration,
        payload.description, payload.document, examId
      );
      db.prepare('DELETE FROM questions WHERE exam_id=?').run(examId);
    } else {
      const info = db.prepare(
        'INSERT INTO exams (title, department, subject, price, duration, description, document) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        payload.title, payload.department, payload.subject, payload.price, payload.duration,
        payload.description, payload.document
      );
      id = Number(info.lastInsertRowid);
    }

    const insert = db.prepare(
      `INSERT INTO questions (exam_id, subject, question_text, option_a, option_b, option_c, option_d,
       correct_option, explanation, order_index)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    payload.questions.forEach((question, index) => {
      insert.run(
        id,
        typeof question.subject === 'string' ? question.subject.trim() : '',
        question.text.trim(),
        question.a.trim(),
        question.b.trim(),
        question.c.trim(),
        question.d.trim(),
        question.correct.toUpperCase(),
        question.explanation.trim(),
        index + 1
      );
    });
    db.exec('COMMIT');
    return id;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

router.post('/login', (req, res) => {
  const { name, password } = req.body || {};
  if (typeof name !== 'string' || name.trim().length === 0) {
    return res.status(400).json({ error: 'Please enter the administrator full name.' });
  }
  if (typeof password !== 'string' || password.length === 0) {
    return res.status(400).json({ error: 'Please enter the administrator password.' });
  }
  const expectedName = String(config.adminName || '').trim().toLowerCase();
  if (name.trim().toLowerCase() !== expectedName || password !== config.adminPassword) {
    return res.status(401).json({ error: 'Incorrect administrator name or password.' });
  }
  const token = signToken({ role: 'admin', admin: true, name: config.adminName });
  return res.json({ token, role: 'admin', name: config.adminName });
});

router.get('/stats', requireAdmin, (req, res) => {
  const total = db.prepare('SELECT COUNT(*) AS c FROM payments').get().c;
  const pending = db.prepare("SELECT COUNT(*) AS c FROM payments WHERE status = 'pending'").get().c;
  const approved = db.prepare("SELECT COUNT(*) AS c FROM payments WHERE status = 'approved'").get().c;
  const rejected = db.prepare("SELECT COUNT(*) AS c FROM payments WHERE status = 'rejected'").get().c;
  const students = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'student'").get().c;
  const revenue = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE status = 'approved'")
    .get().s;
  const attempts = db.prepare('SELECT COUNT(*) AS c FROM exam_attempts').get().c;

  return res.json({ total, pending, approved, rejected, students, revenue, attempts });
});

router.get('/users', requireAdmin, (req, res) => {
  const users = db
    .prepare(
      `SELECT id, full_name, phone, department, device_token_hash
       FROM users WHERE role = 'student' ORDER BY full_name`
    )
    .all()
    .map((user) => ({
      id: user.id,
      fullName: user.full_name,
      phone: user.phone,
      department: user.department,
      deviceLocked: Boolean(user.device_token_hash),
    }));

  return res.json({ users });
});

router.post('/users/:id/device-reset', requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isSafeInteger(userId) || userId < 1) {
    return res.status(400).json({ error: 'A valid student ID is required.' });
  }

  const user = db
    .prepare("SELECT id, full_name FROM users WHERE id = ? AND role = 'student'")
    .get(userId);
  if (!user) return res.status(404).json({ error: 'Student account not found.' });

  db.prepare('UPDATE users SET device_token_hash = NULL WHERE id = ?').run(userId);
  db.prepare('INSERT INTO audit_log (user_id, action, details, ip) VALUES (?, ?, ?, ?)').run(
    userId,
    'student_device_reset',
    `Device lock reset by administrator for ${user.full_name}.`,
    req.ip || ''
  );

  return res.json({ userId, deviceLocked: false });
});

router.get('/exams', requireAdmin, (req, res) => {
  const rows = db
    .prepare(
      `SELECT e.id, e.title, e.department, e.subject, e.price, e.duration, e.description, e.document,
              (SELECT COUNT(*) FROM questions q WHERE q.exam_id=e.id) AS question_count
       FROM exams e ORDER BY e.department, e.title`
    )
    .all();
  return res.json({ exams: rows.map((e) => ({
    id: e.id,
    title: e.title,
    department: e.department,
    subject: e.subject,
    price: e.price,
    duration: e.duration,
    description: e.description,
    document: e.document,
    questionCount: e.question_count,
  })) });
});

router.get('/exams/:id', requireAdmin, (req, res) => {
  const examId = Number(req.params.id);
  const exam = db.prepare('SELECT * FROM exams WHERE id=?').get(examId);
  if (!exam) return res.status(404).json({ error: 'Exam package not found.' });
  const questions = db
    .prepare('SELECT * FROM questions WHERE exam_id=? ORDER BY order_index')
    .all(examId)
    .map((q) => ({
      text: q.question_text,
      a: q.option_a,
      b: q.option_b,
      c: q.option_c,
      d: q.option_d,
      correct: q.correct_option,
      explanation: q.explanation,
      subject: q.subject,
    }));
  return res.json({
    exam: {
      id: exam.id,
      title: exam.title,
      department: exam.department,
      subject: exam.subject,
      price: exam.price,
      duration: exam.duration,
      description: exam.description,
      document: exam.document,
      questions,
    },
  });
});

router.post('/exams', requireAdmin, (req, res) => {
  const parsed = packagePayload(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    const id = savePackage(parsed.value);
    return res.status(201).json({ id });
  } catch (err) {
    console.error('Could not create exam package:', err);
    return res.status(500).json({ error: 'Could not create the exam package.' });
  }
});

router.put('/exams/:id', requireAdmin, (req, res) => {
  const examId = Number(req.params.id);
  if (!Number.isSafeInteger(examId) || examId < 1) {
    return res.status(400).json({ error: 'A valid exam package ID is required.' });
  }
  if (!db.prepare('SELECT id FROM exams WHERE id=?').get(examId)) {
    return res.status(404).json({ error: 'Exam package not found.' });
  }
  const parsed = packagePayload(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    savePackage(parsed.value, examId);
    return res.json({ id: examId });
  } catch (err) {
    console.error('Could not update exam package:', err);
    return res.status(500).json({ error: 'Could not update the exam package.' });
  }
});

router.delete('/exams/:id', requireAdmin, (req, res) => {
  const examId = Number(req.params.id);
  if (!Number.isSafeInteger(examId) || examId < 1) {
    return res.status(400).json({ error: 'A valid exam package ID is required.' });
  }
  if (!db.prepare('SELECT id FROM exams WHERE id=?').get(examId)) {
    return res.status(404).json({ error: 'Exam package not found.' });
  }
  const usage = db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM payments WHERE exam_id=?) AS payments,
       (SELECT COUNT(*) FROM exam_attempts WHERE exam_id=?) AS attempts`
  ).get(examId, examId);
  if (usage.payments === 0 && usage.attempts === 0) {
    db.prepare('DELETE FROM exams WHERE id=?').run(examId);
    return res.json({ id: examId });
  }
  return res.status(409).json({
    error: 'This package has payment or attempt history and cannot be deleted.',
  });
});

router.get('/password-resets', requireAdmin, (req, res) => {
  const rows = db
    .prepare(
      `SELECT r.id, r.user_id, r.phone, r.request_type, r.department,
              r.contact_method, r.contact_value,
              r.status, r.requested_at, r.resolved_at, r.resolved_by, u.full_name
       FROM password_reset_requests r
       JOIN users u ON u.id = r.user_id
       WHERE r.status = 'pending'
       ORDER BY r.requested_at DESC`
    )
    .all();
  return res.json({ requests: rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    fullName: r.full_name,
    phone: r.phone,
    requestType: r.request_type,
    department: r.department,
    contactMethod: r.contact_method,
    contactValue: r.contact_value,
    status: r.status,
    requestedAt: r.requested_at,
  })) });
});

router.post('/password-resets/:id/reset', requireAdmin, async (req, res) => {
  const requestId = Number(req.params.id);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!Number.isSafeInteger(requestId) || requestId < 1) {
    return res.status(400).json({ error: 'A valid reset request ID is required.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });
  }

  const request = db
    .prepare("SELECT * FROM password_reset_requests WHERE id = ? AND status = 'pending'")
    .get(requestId);
  if (!request) return res.status(404).json({ error: 'Pending reset request not found.' });

  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
    .run(hashPassword(password), request.user_id);
  db.prepare('INSERT INTO audit_log (user_id, action, details, ip) VALUES (?, ?, ?, ?)').run(
    request.user_id,
    'password_reset',
    `Password reset by administrator for request #${requestId}.`,
    req.ip || ''
  );

  if (request.contact_method === 'telegram') {
    const message =
      `Your account password has been reset.\nNew password: ${password}\nPlease log in and change it immediately.`;
    try {
      await sendToTelegramUsername(request.contact_value, message);
      db.prepare(
        "UPDATE password_reset_requests SET status = 'resolved', resolved_at = datetime('now'), resolved_by = ? WHERE id = ?"
      ).run(config.adminName, requestId);
      return res.json({
        id: requestId,
        status: 'resolved',
        delivered: true,
        delivery: 'telegram',
      });
    } catch (err) {
      return res.status(502).json({
        error: `Password reset succeeded, but Telegram delivery failed: ${err.message}`,
        passwordReset: true,
        delivered: false,
        delivery: 'telegram',
        botUsername: config.telegram.botUsername,
      });
    }
  }

  db.prepare(
    "UPDATE password_reset_requests SET status = 'resolved', resolved_at = datetime('now'), resolved_by = ? WHERE id = ?"
  ).run(config.adminName, requestId);
  return res.json({ id: requestId, status: 'resolved', delivered: false, delivery: 'manual' });
});

router.get('/payments', requireAdmin, (req, res) => {
  const status = req.query.status;
  const validStatuses = ['pending', 'approved', 'rejected'];
  const filter = validStatuses.includes(status) ? status : null;

  const rows = db
    .prepare(
      `SELECT p.id, p.amount, p.payment_method, p.transaction_ref, p.sender_phone,
              p.status, p.submitted_at, p.approved_at, p.reviewed_by, p.note,
              u.full_name AS student_name, u.phone AS student_phone, u.department AS student_department,
              e.id AS exam_id, e.title AS exam_title, e.department AS exam_department
       FROM payments p
       JOIN users u ON u.id = p.student_id
       JOIN exams e ON e.id = p.exam_id
       ${filter ? 'WHERE p.status = ?' : ''}
       ORDER BY CASE p.status WHEN 'pending' THEN 0 ELSE 1 END, p.submitted_at DESC`
    )
    .all(...(filter ? [filter] : []));

  return res.json({
    payments: rows.map((r) => ({
      id: r.id,
      studentName: r.student_name,
      studentPhone: r.student_phone,
      studentDepartment: r.student_department,
      examId: r.exam_id,
      examTitle: r.exam_title,
      examDepartment: r.exam_department,
      amount: r.amount,
      method: r.payment_method,
      transactionRef: r.transaction_ref,
      senderPhone: r.sender_phone,
      status: r.status,
      submittedAt: r.submitted_at,
      approvedAt: r.approved_at,
      reviewedBy: r.reviewed_by,
      note: r.note,
    })),
  });
});

function review(req, res, status) {
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found.' });
  if (payment.status === status) {
    return res.status(409).json({ error: `Payment is already ${status}.` });
  }

  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  db.prepare(
    `UPDATE payments SET status = ?, approved_at = CASE WHEN ? = 'approved' THEN datetime('now') ELSE NULL END,
     reviewed_by = ?, note = ? WHERE id = ?`
  ).run(status, status, config.adminName, note, payment.id);

  db.prepare('INSERT INTO audit_log (user_id, action, details, ip) VALUES (?, ?, ?, ?)').run(
    payment.student_id,
    `payment_${status}`,
    `Payment #${payment.id} for exam #${payment.exam_id} (${payment.amount} ETB)`,
    req.ip || ''
  );

  return res.json({ id: payment.id, status });
}

router.post('/payments/:id/approve', requireAdmin, (req, res) => review(req, res, 'approved'));
router.post('/payments/:id/reject', requireAdmin, (req, res) => review(req, res, 'rejected'));

router.get('/attempts', requireAdmin, (req, res) => {
  const rows = db
    .prepare(
      `SELECT a.id, u.full_name AS student_name, u.phone AS student_phone,
              e.title AS exam_title, a.subject, a.score, a.total, a.end_time
       FROM exam_attempts a
       JOIN users u ON u.id = a.student_id
       JOIN exams e ON e.id = a.exam_id
       ORDER BY a.end_time DESC LIMIT 100`
    )
    .all();
  return res.json({ attempts: rows });
});

module.exports = router;

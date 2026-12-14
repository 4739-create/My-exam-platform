const express = require('express');
const db = require('../db');
const { verifyToken, isBoundDevice, DEVICE_LOCKED_ERROR } = require('../lib/auth');
const { hasApprovedAccess, hasPendingPayment } = require('../lib/access');

const router = express.Router();

function optionalAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.cookies && req.cookies.token;
  const payload = token ? verifyToken(token) : null;
  if (payload && payload.sub) {
    if (payload.role === 'student' && !isBoundDevice(req, payload.sub)) {
      return res.status(403).json({
        error: DEVICE_LOCKED_ERROR,
        code: 'DEVICE_LOCKED',
      });
    }
    req.user = payload;
  }
  return next();
}

function accessState(userId, examId) {
  if (!userId) return 'guest';
  if (hasApprovedAccess(userId, examId)) return 'approved';
  if (hasPendingPayment(userId, examId)) return 'pending';
  return 'locked';
}

function subjectsForDepartment(department) {
  const normalized = String(department || '').trim().toLowerCase();
  if (normalized === 'grade 12 natural science') {
    return ['English', 'Mathematics', 'Scholastic Aptitude', 'Biology', 'Physics', 'Chemistry'];
  }
  if (normalized === 'grade 12 social science') {
    return ['English', 'Mathematics', 'Scholastic Aptitude', 'History', 'Geography', 'Economics'];
  }
  return [];
}

function subjectDocument(document, subject) {
  if (!subject) return document;
  const marker = `=== SUBJECT: ${subject} ===`;
  const start = document.indexOf(marker);
  if (start < 0) return document;
  const contentStart = start + marker.length;
  const nextMarker = document.indexOf('\n=== SUBJECT:', contentStart);
  return document.slice(contentStart, nextMarker < 0 ? undefined : nextMarker).trim();
}

function combinedDocument(document) {
  return String(document).replace(/=== SUBJECT: ([^=]+) ===/g, '\n\n$1\n\n');
}

router.get('/', optionalAuth, (req, res) => {
  const exams = db
    .prepare(
      `SELECT e.id, e.title, e.department, e.subject, e.price, e.duration, e.description,
              (SELECT COUNT(*) FROM questions q WHERE q.exam_id = e.id) AS question_count
       FROM exams e
       WHERE NOT (e.department LIKE 'Grade 12%' AND e.subject != '')
       ORDER BY e.department`
    )
    .all();

  const data = exams.map((e) => ({
    id: e.id,
    title: e.title,
    department: e.department,
    subject: e.subject,
    subjects: subjectsForDepartment(e.department),
    price: e.price,
    duration: e.duration,
    description: e.description,
    questionCount: e.question_count,
    access: accessState(req.user && req.user.sub, e.id),
  }));

  return res.json({ exams: data });
});

router.get('/attempts/mine', optionalAuth, (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in to continue.' });
  const rows = db
    .prepare(
      `SELECT a.id, a.subject, a.score, a.total, a.end_time, e.title AS exam_title, e.department
       FROM exam_attempts a
       JOIN exams e ON e.id = a.exam_id
       WHERE a.student_id = ?
       ORDER BY a.end_time DESC`
    )
    .all(req.user.sub);
  return res.json({
    attempts: rows.map((r) => ({
      id: r.id,
      examTitle: r.exam_title,
      department: r.department,
      subject: r.subject,
      score: r.score,
      total: r.total,
      percentage: r.total ? Math.round((r.score / r.total) * 100) : 0,
      endTime: r.end_time,
    })),
  });
});

router.get('/:id', optionalAuth, (req, res) => {
  const exam = db
    .prepare(
      `SELECT e.id, e.title, e.department, e.subject, e.price, e.duration, e.description,
              (SELECT COUNT(*) FROM questions q WHERE q.exam_id = e.id) AS question_count
       FROM exams e WHERE e.id = ?`
    )
    .get(req.params.id);

  if (!exam) return res.status(404).json({ error: 'Exam package not found.' });

  return res.json({
    exam: {
      id: exam.id,
      title: exam.title,
      department: exam.department,
      subject: exam.subject,
      subjects: subjectsForDepartment(exam.department),
      price: exam.price,
      duration: exam.duration,
      description: exam.description,
      questionCount: exam.question_count,
      access: accessState(req.user && req.user.sub, exam.id),
    },
  });
});

router.get('/:id/document', optionalAuth, (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in to continue.' });

  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(req.params.id);
  if (!exam) return res.status(404).json({ error: 'Exam package not found.' });

  if (!hasApprovedAccess(req.user.sub, exam.id)) {
    return res.status(403).json({ error: 'Access locked. Payment approval is required to open this document.' });
  }

  const student = db.prepare('SELECT full_name, phone FROM users WHERE id = ?').get(req.user.sub);
  const subject = String(req.query.subject || '').trim();
  const allowedSubjects = subjectsForDepartment(exam.department);
  if (subject && allowedSubjects.length && !allowedSubjects.includes(subject)) {
    return res.status(400).json({ error: 'Please choose a subject.' });
  }

  return res.json({
    document: subject ? subjectDocument(exam.document, subject) : combinedDocument(exam.document),
    title: subject ? `${subject} - ${exam.title}` : exam.title,
    watermark: `${student.full_name} | ${student.phone}`,
  });
});

router.get('/:id/questions', optionalAuth, (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in to continue.' });

  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(req.params.id);
  if (!exam) return res.status(404).json({ error: 'Exam package not found.' });

  if (!hasApprovedAccess(req.user.sub, exam.id)) {
    return res.status(403).json({ error: 'Access locked. Payment approval is required to take this mock exam.' });
  }

  const subject = String(req.query.subject || '').trim();
  const allowedSubjects = subjectsForDepartment(exam.department);
  if (allowedSubjects.length && !allowedSubjects.includes(subject)) {
    return res.status(400).json({ error: 'Please choose a subject.' });
  }

  const questionRows = subject
    ? db.prepare(
        `SELECT id, question_text, option_a, option_b, option_c, option_d, order_index
         FROM questions WHERE exam_id = ? AND subject = ? ORDER BY order_index`
      ).all(exam.id, subject)
    : db.prepare(
        `SELECT id, question_text, option_a, option_b, option_c, option_d, order_index
         FROM questions WHERE exam_id = ? ORDER BY order_index`
      ).all(exam.id);
  const questions = questionRows
    .map((q) => ({
      id: q.id,
      text: q.question_text,
      options: { A: q.option_a, B: q.option_b, C: q.option_c, D: q.option_d },
    }));

  return res.json({
    exam: {
      id: exam.id,
      title: subject ? `${subject} - ${exam.title}` : exam.title,
      duration: exam.duration,
      questionCount: questions.length,
    },
    questions,
  });
});

router.post('/:id/submit', optionalAuth, (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in to continue.' });

  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(req.params.id);
  if (!exam) return res.status(404).json({ error: 'Exam package not found.' });

  if (!hasApprovedAccess(req.user.sub, exam.id)) {
    return res.status(403).json({ error: 'Access locked. Payment approval is required to submit this exam.' });
  }

  const answers = (req.body && req.body.answers) || {};
  const subject = String((req.body && req.body.subject) || '').trim();
  const allowedSubjects = subjectsForDepartment(exam.department);
  if (allowedSubjects.length && !allowedSubjects.includes(subject)) {
    return res.status(400).json({ error: 'Please choose a subject.' });
  }
  const questions = subject
    ? db.prepare('SELECT * FROM questions WHERE exam_id = ? AND subject = ? ORDER BY order_index')
      .all(exam.id, subject)
    : db.prepare('SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index')
      .all(exam.id);

  let score = 0;
  const review = questions.map((q) => {
    const selected = typeof answers[q.id] === 'string' ? answers[q.id].toUpperCase() : null;
    const correct = selected === q.correct_option;
    if (correct) score += 1;
    return {
      id: q.id,
      text: q.question_text,
      options: { A: q.option_a, B: q.option_b, C: q.option_c, D: q.option_d },
      selected,
      correctOption: q.correct_option,
      isCorrect: correct,
      explanation: q.explanation,
    };
  });

  const total = questions.length;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO exam_attempts (student_id, exam_id, subject, start_time, end_time, score, total, answers_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(req.user.sub, exam.id, subject, now, now, score, total, JSON.stringify(answers));

  return res.json({
    score,
    total,
    percentage: total ? Math.round((score / total) * 100) : 0,
    review,
  });
});

module.exports = router;

(function () {
  const { api, money, escapeHtml, Auth } = window.App;

  if (!window.App.requireStudent()) return;

  function statusBadge(status) {
    const map = { pending: 'Pending', approved: 'Paid / Approved', rejected: 'Rejected' };
    return '<span class="status ' + status + '">' + (map[status] || status) + '</span>';
  }

  function grade12Subjects(department) {
    const normalized = String(department || '').trim().toLowerCase();
    if (normalized === 'grade 12 natural science') {
      return ['English', 'Mathematics', 'Scholastic Aptitude', 'Biology', 'Physics', 'Chemistry'];
    }
    if (normalized === 'grade 12 social science') {
      return ['English', 'Mathematics', 'Scholastic Aptitude', 'History', 'Geography', 'Economics'];
    }
    return [];
  }

  function grade12SubjectActions(exam) {
    const subjects = exam.subjects || grade12Subjects(exam.department);
    if (!subjects.length) return '';
    return '<div class="subject-actions dashboard-subject-actions">' +
      subjects.map((subject) => {
        const query = '&subject=' + encodeURIComponent(subject);
        return '<div class="subject-action">' +
          '<strong>' + escapeHtml(subject) + '</strong>' +
          '<a class="btn btn-sm" href="mock.html?exam=' + exam.id + query + '">Practice</a>' +
          '<a class="btn btn-outline btn-sm" href="exam.html?exam=' + exam.id + query + '">Read</a>' +
          '</div>';
      }).join('') +
      '</div>';
  }

  function paymentAction(p) {
    if (p.status === 'approved') {
      const subjectActions = grade12SubjectActions({
        id: p.examId,
        department: p.department,
      });
      if (subjectActions) return subjectActions;
      return (
        '<div class="study-actions payment-study-actions">' +
        '<a class="btn btn-sm study-document" href="exam.html?exam=' + p.examId + '">Read document</a>' +
        '<a class="btn btn-outline btn-sm study-mock" href="mock.html?exam=' + p.examId + '">Take mock exam</a>' +
        '</div>'
      );
    }

    if (p.status === 'pending') {
      return '<span class="small muted">Awaiting admin verification</span>';
    }
    return '<a class="btn btn-sm" href="payment.html?exam=' + p.examId + '">Try again</a>';
  }

  async function loadPayments() {
    const body = document.getElementById('paymentsBody');
    try {
      const { payments } = await api('/payments/mine', { auth: true });
      if (!payments.length) {
        body.innerHTML =
          '<tr><td colspan="6" class="muted">You have not submitted any payment yet. Choose a package below.</td></tr>';
        return;
      }
      body.innerHTML = payments
        .map(
          (p) =>
            '<tr>' +
            '<td><strong>' + escapeHtml(p.examTitle) + '</strong><br><span class="small muted">' +
            escapeHtml(p.department) + '</span></td>' +
            '<td>' + money(p.amount) + '</td>' +
            '<td><span class="small">' + escapeHtml(p.transactionRef) + '</span></td>' +
            '<td>' + statusBadge(p.status) + (p.note ? '<br><span class="small muted">' + escapeHtml(p.note) + '</span>' : '') + '</td>' +
            '<td class="small">' + escapeHtml((p.submittedAt || '').replace('T', ' ')) + '</td>' +
            '<td class="dashboard-action-cell">' + paymentAction(p) + '</td>' +
            '</tr>'
        )
        .join('');
    } catch (err) {
      body.innerHTML = '<tr><td colspan="6" class="muted">' + escapeHtml(err.message) + '</td></tr>';
    }
  }

  async function loadCatalog() {
    const grid = document.getElementById('catalogGrid');
    const title = document.getElementById('catalogTitle');
    const subtitle = document.getElementById('catalogSubtitle');
    try {
      const { exams } = await api('/exams', { auth: true });
      const dept = String((Auth.user && Auth.user.department) || '').trim().toLowerCase();
      const isGrade12Student = dept.startsWith('grade 12 ');
      const mine = dept
        ? exams.filter((exam) => {
            const examDepartment = String(exam.department || '').trim().toLowerCase();
            return isGrade12Student
              ? examDepartment.startsWith('grade 12 ')
              : examDepartment === dept;
          })
        : [];

      if (title) {
        title.textContent = isGrade12Student ? 'Grade 12 entrance packages' : 'Your department package';
      }

      async function loadResults() {
        const body = document.getElementById('resultsBody');
        try {
          const { attempts } = await api('/exams/attempts/mine', { auth: true });
          if (!attempts.length) {
            body.innerHTML = '<tr><td colspan="5" class="muted">No mock exam results yet.</td></tr>';
            return;
          }
          body.innerHTML = attempts.map((attempt) =>
            '<tr><td><strong>' + escapeHtml(attempt.examTitle) + '</strong><br>' +
            '<span class="small muted">' + escapeHtml(attempt.department) + '</span></td>' +
            '<td>' + escapeHtml(attempt.subject || 'All subjects') + '</td>' +
            '<td>' + attempt.score + ' / ' + attempt.total + '</td>' +
            '<td><strong>' + attempt.percentage + '%</strong></td>' +
            '<td class="small">' + escapeHtml((attempt.endTime || '').replace('T', ' ')) + '</td></tr>'
          ).join('');
        } catch (err) {
          body.innerHTML = '<tr><td colspan="5" class="muted">' + escapeHtml(err.message) + '</td></tr>';
        }
      }
      if (subtitle) {
        subtitle.textContent = dept
          ? isGrade12Student
            ? 'Choose between Natural Science and Social Science entrance preparation.'
            : 'Only packages for ' + (Auth.user && Auth.user.department) + ' are shown here.'
          : 'Your account does not have a department selected.';
      }

      if (!dept || !mine.length) {
        grid.innerHTML =
          '<div class="card"><p class="muted">' +
          (dept
            ? 'There are no exam packages available for your department yet.'
            : 'Please contact the administrator to update your department.') +
          '</p></div>';
        return;
      }

      grid.innerHTML = mine
        .map((exam) => {
          let action;
          if (exam.access === 'approved') {
            action = grade12SubjectActions(exam) || '<div class="study-actions package-study-actions">' +
              '<a class="btn btn-sm study-document" href="exam.html?exam=' + exam.id + '">Read</a>' +
              '<a class="btn btn-outline btn-sm study-mock" href="mock.html?exam=' + exam.id + '">Practice</a>' +
              '</div>';
          } else if (exam.access === 'pending') {
            action = '<span class="status pending">Pending</span>';
          } else {
            action = '<a class="btn btn-sm" href="payment.html?exam=' + exam.id + '">Pay &amp; Unlock</a>';
          }
          return (
            '<article class="card exam-card">' +
            '<span class="dept">' + escapeHtml(exam.department) + '</span>' +
            '<h3>' + escapeHtml(exam.title) + '</h3>' +
            '<div class="exam-meta"><span>' + exam.questionCount + ' questions</span><span>' + exam.duration + ' min</span></div>' +
            '<div class="exam-price">' + money(exam.price) + '</div>' +
            '<div class="actions">' + action + '</div>' +
            '</article>'
          );
        })
        .join('');
    } catch (err) {
      grid.innerHTML = '<p class="muted">' + escapeHtml(err.message) + '</p>';
    }
  }

  async function loadUser() {
    try {
      const data = await api('/auth/me', { auth: true });
      Auth.user = data.user;
      document.getElementById('welcome').textContent =
        'Welcome, ' + data.user.fullName + ' (' + data.user.department + ').';
      return true;
    } catch (err) {
      if (err.code === 'DEVICE_LOCKED') {
        location.href = 'login.html?device=locked';
      } else if (err.status === 401) {
        window.App.logout();
      } else {
        document.getElementById('alertBox').innerHTML =
          '<div class="alert error">' + escapeHtml(err.message) + '</div>';
      }
      return false;
    }
  }

  async function initialize() {
    if (!(await loadUser())) return;
    loadPayments();
    loadCatalog();
    loadResults();
  }

  initialize();
})();

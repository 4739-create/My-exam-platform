(function () {
  const { api, money, escapeHtml, Auth, toast } = window.App;

  async function loadConfig() {
    try {
      const cfg = await api('/config');
      ['telebirrInline', 'telebirrInline2'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = cfg.telebirrAccount;
      });
    } catch {
      /* ignore */
    }
  }

  function actionButtons(exam) {
    if (exam.access === 'approved') {
      return (
        '<a class="btn btn-sm" href="exam.html?exam=' + exam.id + '">Open Document</a>' +
        '<a class="btn btn-outline btn-sm" href="mock.html?exam=' + exam.id + '">Start Mock Exam</a>'
      );
    }
    if (exam.access === 'pending') {
      return (
        '<span class="status pending">Pending approval</span>' +
        '<a class="btn btn-ghost btn-sm" href="dashboard.html">View status</a>'
      );
    }
    return '<a class="btn btn-sm" href="payment.html?exam=' + exam.id + '">Pay &amp; Unlock</a>';
  }

  function packageType(exam) {
    return String(exam.department || '').trim().toLowerCase().startsWith('grade 12')
      ? 'Grade 12 Entrance'
      : 'Higher Education Exit';
  }

  function subjectList(exam) {
    if (!exam.subjects || !exam.subjects.length) return '';
    return '<div class="subject-list" aria-label="Included subjects">' +
      exam.subjects.map((subject) => '<span>' + escapeHtml(subject) + '</span>').join('') +
      '</div>';
  }

  async function loadCatalog() {
    const grid = document.getElementById('catalogGrid');
    try {
      const isStudent = Boolean(Auth.studentToken);
      const [catalog, profile] = await Promise.all([
        api('/exams', { auth: isStudent }),
        isStudent ? api('/auth/me', { auth: true }) : Promise.resolve(null),
      ]);
      const department = profile
        ? String(profile.user.department || '').trim()
        : '';
      const normalizedDepartment = department.toLowerCase();
      const exams = isStudent
        ? catalog.exams.filter(
            (exam) => String(exam.department || '').trim().toLowerCase() === normalizedDepartment
          )
        : catalog.exams;

      const heading = document.getElementById('catalogHeading');
      const description = document.getElementById('catalogDescription');
      const registerLink = document.getElementById('catalogRegisterLink');
      if (heading) heading.textContent = isStudent ? 'Your exam package' : 'Exit & Grade 12 Entrance Exam Packages';
      if (description) {
        description.textContent = isStudent
          ? department
            ? 'Packages available for ' + department + '.'
            : 'Your account does not have a department selected.'
          : 'Choose a higher education exit exam or Grade 12 entrance preparation package.';
      }
      if (registerLink && isStudent) registerLink.classList.add('hidden');

      if (!exams.length) {
        grid.innerHTML = isStudent
          ? '<p class="muted">' +
            (department
              ? 'No exam packages are currently available for ' + escapeHtml(department) + '.'
              : 'Please contact the administrator to update your department.') +
            '</p>'
          : '<p class="muted">No exam packages are available yet.</p>';
        return;
      }
      grid.innerHTML = exams
        .map(
          (exam) =>
            '<article class="card exam-card">' +
            '<span class="exam-type">' + packageType(exam) + '</span>' +
            '<span class="dept">' + escapeHtml(exam.department) + '</span>' +
            '<h3>' + escapeHtml(exam.title) + '</h3>' +
            '<p class="muted small">' + escapeHtml(exam.description) + '</p>' +
            subjectList(exam) +
            '<div class="exam-meta">' +
            '<span>' + exam.questionCount + ' questions</span>' +
            '<span>' + exam.duration + ' minutes</span>' +
            '</div>' +
            '<div class="exam-price">' + money(exam.price) + '</div>' +
            '<div class="actions">' + actionButtons(exam) + '</div>' +
            '</article>'
        )
        .join('');
    } catch (err) {
      grid.innerHTML = '<p class="muted">Could not load packages: ' + escapeHtml(err.message) + '</p>';
      toast(err.message, 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    loadConfig();
    loadCatalog();
  });
})();

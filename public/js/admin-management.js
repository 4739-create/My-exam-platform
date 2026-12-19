(function () {
  const { api, money, escapeHtml, Auth, toast } = window.App;
  const adminAlert = document.getElementById('adminAlert');
  const passwordResetAlert = document.getElementById('passwordResetAlert');

  function clearPackageForm() {
    document.getElementById('packageForm').reset();
    document.getElementById('packageId').value = '';
    document.getElementById('savePackageBtn').textContent = 'Save package';
  }

  async function loadPackages() {
    const body = document.getElementById('packageTableBody');
    body.innerHTML = '<tr><td colspan="5" class="muted">Loading...</td></tr>';
    try {
      const { exams } = await api('/admin/exams', { admin: true });
      if (!exams.length) {
        body.innerHTML = '<tr><td colspan="5" class="muted">No exam packages found.</td></tr>';
        return;
      }
      body.innerHTML = exams.map((exam) =>
        '<tr><td class="package-name-cell"><strong>' + escapeHtml(exam.title) + '</strong></td>' +
        '<td class="package-department-cell">' + escapeHtml(exam.department) + '</td>' +
        '<td class="package-price-cell">' + money(exam.price) + '</td>' +
        '<td class="package-question-cell">' + exam.questionCount + '</td>' +
        '<td class="package-action-cell"><div class="package-actions">' +
        '<button class="btn btn-sm edit-package" type="button" data-id="' + exam.id + '">Edit</button>' +
        '<button class="btn btn-ghost btn-sm delete-package" type="button" data-id="' + exam.id + '">Delete</button>' +
        '</div></td></tr>'
      ).join('');
      body.querySelectorAll('.edit-package').forEach((button) =>
        button.addEventListener('click', () => editPackage(button.dataset.id))
      );
      body.querySelectorAll('.delete-package').forEach((button) =>
        button.addEventListener('click', () => deletePackage(button.dataset.id))
      );
    } catch (err) {
      body.innerHTML = '<tr><td colspan="5" class="muted">' + escapeHtml(err.message) + '</td></tr>';
    }
  }

  async function editPackage(examId) {
    try {
      const { exam } = await api('/admin/exams/' + encodeURIComponent(examId), { admin: true });
      document.getElementById('packageId').value = exam.id;
      document.getElementById('packageTitle').value = exam.title;
      document.getElementById('packageDepartment').value = exam.department;
      document.getElementById('packageSubject').value = exam.subject || '';
      document.getElementById('packagePrice').value = exam.price;
      document.getElementById('packageDuration').value = exam.duration;
      document.getElementById('packageDescription').value = exam.description;
      document.getElementById('packageDocument').value = exam.document;
      document.getElementById('packageQuestions').value = JSON.stringify(exam.questions, null, 2);
      document.getElementById('savePackageBtn').textContent = 'Update package';
      document.getElementById('packageForm').scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      adminAlert.innerHTML = '<div class="alert error">' + escapeHtml(err.message) + '</div>';
    }
  }

  async function deletePackage(examId) {
    if (!confirm('Delete this exam package? This is only allowed when it has no payment or attempt history.')) return;
    try {
      await api('/admin/exams/' + encodeURIComponent(examId), { method: 'DELETE', admin: true });
      toast('Exam package deleted.', 'success');
      clearPackageForm();
      loadPackages();
    } catch (err) {
      adminAlert.innerHTML = '<div class="alert error">' + escapeHtml(err.message) + '</div>';
    }
  }

  async function loadPasswordResets() {
    const body = document.getElementById('passwordResetBody');
    body.innerHTML = '<tr><td colspan="7" class="muted">Loading...</td></tr>';
    try {
      const { requests } = await api('/admin/password-resets', { admin: true });
      if (!requests.length) {
        body.innerHTML = '<tr><td colspan="7" class="muted">No pending password reset requests.</td></tr>';
        return;
      }
      body.innerHTML = requests.map((request) => {
        const contact = contactLink(request);
        return (
        '<tr><td><strong>' + escapeHtml(request.fullName) + '</strong></td>' +
        '<td>' + escapeHtml(request.phone) + '</td>' +
        '<td>' + escapeHtml(request.requestType === 'forgot_phone' ? 'Forgot phone number' : 'Forgot password') + '</td>' +
        '<td>' + escapeHtml(request.department || '-') + '</td>' +
        '<td>' + contact + '</td>' +
        '<td class="small">' + escapeHtml((request.requestedAt || '').replace('T', ' ')) + '</td>' +
        '<td><button class="btn btn-sm password-reset" type="button" data-id="' + request.id +
        '" data-name="' + escapeHtml(request.fullName) +
        '" data-contact="' + escapeHtml(request.contactMethod || 'phone') +
        '" data-value="' + escapeHtml(request.contactValue || request.phone) + '">Reset password</button></td></tr>'
        );
      }).join('');
      body.querySelectorAll('.password-reset').forEach((button) =>
        button.addEventListener('click', () =>
          resetPassword(button.dataset.id, button.dataset.name, button.dataset.contact, button.dataset.value)
        )
      );
    } catch (err) {
      body.innerHTML = '<tr><td colspan="7" class="muted">' + escapeHtml(err.message) + '</td></tr>';
    }
  }

  function contactLink(request) {
    const method = request.contactMethod || 'phone';
    const value = request.contactValue || request.phone;
    if (!value) return '<span class="small muted">No contact detail</span>';
    if (method === 'telegram') {
      const username = value.replace(/^@/, '');
      return '<a class="btn btn-sm" href="https://t.me/' + encodeURIComponent(username) +
        '" target="_blank" rel="noopener">Telegram</a>';
    }
    const digits = value.replace(/\D/g, '');
    if (method === 'whatsapp') {
      return '<a class="btn btn-sm" href="https://wa.me/' + encodeURIComponent(digits) +
        '" target="_blank" rel="noopener">WhatsApp</a>';
    }
    return '<a class="btn btn-sm" href="tel:' + encodeURIComponent(value) + '">Call / SMS</a>';
  }

  async function resetPassword(requestId, fullName, contactMethod, contactValue) {
    passwordResetAlert.innerHTML = '';
    const password = prompt('Enter a new password for ' + fullName + ' (at least 6 characters):');
    if (!password) return;
    if (password.length < 6) {
      passwordResetAlert.innerHTML = '<div class="alert error">New password must be at least 6 characters.</div>';
      return;
    }
    try {
      const result = await api('/admin/password-resets/' + encodeURIComponent(requestId) + '/reset', {
        method: 'POST',
        admin: true,
        body: { password },
      });
      if (result.delivered) {
        passwordResetAlert.innerHTML =
          '<div class="alert success"><strong>Password reset and sent to the customer by Telegram.</strong></div>';
        toast('Password sent to Telegram.', 'success');
        loadPasswordResets();
        return;
      }
      passwordResetAlert.innerHTML =
        '<div class="alert success"><strong>Password reset successfully.</strong></div>';
      toast('Password reset successfully.', 'success');
      const message = 'Your account password has been reset. New password: ' + password +
        '\nPlease log in and change it immediately.';
      const encodedMessage = encodeURIComponent(message);
      const username = contactValue.replace(/^@/, '');
      const customerChatLink = 'https://t.me/' + encodeURIComponent(username);
      const telegramChatLink = customerChatLink + '?text=' + encodedMessage;
      const telegramAppLink = 'tg://resolve?domain=' + encodeURIComponent(username) +
        '&text=' + encodedMessage;
      const link = contactMethod === 'telegram'
        ? telegramChatLink
        : contactMethod === 'whatsapp'
          ? 'https://wa.me/' + encodeURIComponent(contactValue.replace(/\D/g, '')) +
            '?text=' + encodedMessage
          : 'sms:' + encodeURIComponent(contactValue) + '?body=' + encodedMessage;
      passwordResetAlert.innerHTML =
        '<div class="alert success">' +
        '<strong>Password reset successfully.</strong><br>' +
        '<span>New password: <code id="resetPasswordValue">' + escapeHtml(password) + '</code></span><br>' +
        '<button class="btn btn-sm mt" type="button" id="copyResetPassword">Copy password</button> ' +
        '<a class="btn btn-outline btn-sm mt" href="' + link +
        '" target="_blank" rel="noopener">Send password by ' + escapeHtml(contactMethod) + '</a>' +
        (contactMethod === 'telegram'
          ? ' <a class="btn btn-ghost btn-sm mt" href="' + telegramAppLink +
            '" target="_blank" rel="noopener">Open in Telegram app</a>'
          : '') +
        '<p class="small mt">' +
        (contactMethod === 'telegram'
          ? 'Telegram will open its recipient selector with the password message prefilled. Choose the customer chat and press Send.'
          : 'The message is prefilled. Review it and press Send in the contact app.') +
        '</p>' +
        '</div>';
      document.getElementById('copyResetPassword').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(password);
          toast('Password copied.', 'success');
        } catch {
          toast('Could not copy automatically. Select the password and copy it manually.', 'error');
        }
      });
      loadPasswordResets();
    } catch (err) {
      if (err.passwordReset) {
        const botUsername = err.botUsername || 'EthioExamPrepBot';
        const username = String(contactValue || '').replace(/^@/, '');
        const customerChatLink = 'https://t.me/' + encodeURIComponent(username);
        const manualMessage = 'Your account password has been reset. New password: ' + password +
          '\nPlease log in and change it immediately.';
        const manualChatLink = customerChatLink + '?text=' + encodeURIComponent(manualMessage);
        const manualAppLink = 'tg://resolve?domain=' + encodeURIComponent(username) +
          '&text=' + encodeURIComponent(manualMessage);
        passwordResetAlert.innerHTML =
          '<div class="alert error">' +
          '<strong>Password was reset, but Telegram delivery failed.</strong><br>' +
          escapeHtml(err.message) +
          '<a class="btn btn-outline btn-sm mt" href="' + manualChatLink +
          '" target="_blank" rel="noopener">Send password manually by Telegram</a> ' +
          '<a class="btn btn-ghost btn-sm mt" href="' + manualAppLink +
          '" target="_blank" rel="noopener">Open in Telegram app</a>' +
          '<button class="btn btn-sm mt" type="button" id="copyFailedResetPassword">Copy new password</button>' +
          '<p class="small mt">Manual delivery opens the customer chat with the password message prefilled. Press Send in Telegram.</p>' +
          '<button class="btn btn-ghost btn-sm mt" type="button" id="retryTelegramDelivery">Retry automatic delivery</button> ' +
          '<a class="btn btn-ghost btn-sm mt" href="https://t.me/' + encodeURIComponent(botUsername) +
          '?start=reset" target="_blank" rel="noopener">Open the Telegram bot</a>' +
          '</div>';
        document.getElementById('copyFailedResetPassword').addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(password);
            toast('New password copied.', 'success');
          } catch {
            toast('Could not copy automatically. The password is shown in the reset prompt.', 'error');
          }
        });
        document.getElementById('retryTelegramDelivery').addEventListener('click', () =>
          resetPassword(requestId, fullName, contactMethod, contactValue)
        );
        return;
      }
      passwordResetAlert.innerHTML = '<div class="alert error">' + escapeHtml(err.message) + '</div>';
    }
  }

  document.getElementById('clearPackageBtn').addEventListener('click', clearPackageForm);
  document.getElementById('packageForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    adminAlert.innerHTML = '';
    let questions;
    try {
      questions = JSON.parse(document.getElementById('packageQuestions').value);
    } catch {
      adminAlert.innerHTML = '<div class="alert error">Questions JSON is invalid.</div>';
      return;
    }
    const examId = document.getElementById('packageId').value;
    const body = {
      title: document.getElementById('packageTitle').value,
      department: document.getElementById('packageDepartment').value,
      subject: document.getElementById('packageSubject').value,
      price: document.getElementById('packagePrice').value,
      duration: document.getElementById('packageDuration').value,
      description: document.getElementById('packageDescription').value,
      document: document.getElementById('packageDocument').value,
      questions,
    };
    try {
      await api('/admin/exams' + (examId ? '/' + encodeURIComponent(examId) : ''), {
        method: examId ? 'PUT' : 'POST',
        admin: true,
        body,
      });
      toast(examId ? 'Exam package updated.' : 'Exam package created.', 'success');
      clearPackageForm();
      loadPackages();
    } catch (err) {
      adminAlert.innerHTML = '<div class="alert error">' + escapeHtml(err.message) + '</div>';
    }
  });

  window.AdminManagement = { loadPackages, loadPasswordResets };
  if (Auth.adminToken) {
    loadPackages();
    loadPasswordResets();
  }
})();

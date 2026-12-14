(function () {
  const { api, escapeHtml } = window.App;
  const passwordForm = document.getElementById('forgotPasswordForm');
  const phoneForm = document.getElementById('forgotPhoneForm');
  const alertBox = document.getElementById('alertBox');
  const successBox = document.getElementById('requestSuccess');
  const recoverySteps = document.getElementById('recoverySteps');

  function showSuccess(type, contactMethod) {
    passwordForm.classList.add('hidden');
    phoneForm.classList.add('hidden');
    recoverySteps.classList.add('hidden');
    alertBox.innerHTML = '';
    successBox.classList.remove('hidden');
    document.getElementById('telegramBotStart').classList.toggle('hidden', contactMethod !== 'telegram');
    document.getElementById('requestSuccessTitle').textContent =
      type === 'phone'
        ? 'Phone recovery request sent'
        : 'Password reset request sent';
    document.getElementById('requestSuccessText').textContent =
      'Your request was submitted successfully. The administrator will verify your account and contact you by ' +
      (contactMethod === 'whatsapp'
        ? 'WhatsApp'
        : contactMethod === 'telegram'
          ? 'Telegram'
          : 'phone call or SMS') +
      '.';
  }

  function showMode(mode) {
    alertBox.innerHTML = '';
    successBox.classList.add('hidden');
    recoverySteps.classList.remove('hidden');
    passwordForm.classList.toggle('hidden', mode !== 'password');
    phoneForm.classList.toggle('hidden', mode !== 'phone');
    document.getElementById('forgotPasswordBtn').classList.toggle('btn-outline', mode !== 'password');
    document.getElementById('forgotPhoneBtn').classList.toggle('btn-outline', mode !== 'phone');
  }

  document.getElementById('forgotPasswordBtn').addEventListener('click', () => showMode('password'));
  document.getElementById('forgotPhoneBtn').addEventListener('click', () => showMode('phone'));

  passwordForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.innerHTML = '';
    const phone = document.getElementById('phone').value.trim();
    const contactMethod = document.getElementById('passwordContactMethod').value;
    const enteredContactValue = document.getElementById('passwordContactValue').value.trim();
    const contactValue = enteredContactValue || (contactMethod === 'telegram' ? '' : phone);
    if (!phone) {
      alertBox.innerHTML = '<div class="alert error">Please enter your phone number.</div>';
      return;
    }
    if (contactMethod === 'telegram' && !contactValue) {
      alertBox.innerHTML = '<div class="alert error">Enter your Telegram username.</div>';
      return;
    }

    try {
      const data = await api('/auth/password-reset-request', {
        method: 'POST',
        body: { mode: 'forgot_password', phone, contactMethod, contactValue },
      });
      showSuccess('password', contactMethod);
      passwordForm.reset();
    } catch (err) {
      alertBox.innerHTML = '<div class="alert error">' + escapeHtml(err.message) + '</div>';
    }
  });

  phoneForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.innerHTML = '';
    const fullName = document.getElementById('fullName').value.trim();
    const department = document.getElementById('department').value.trim();
    const contactMethod = document.getElementById('phoneContactMethod').value;
    const contactValue = document.getElementById('phoneContactValue').value.trim();
    if (!fullName || !department) {
      alertBox.innerHTML = '<div class="alert error">Please enter your full name and department.</div>';
      return;
    }
    try {
      const data = await api('/auth/password-reset-request', {
        method: 'POST',
        body: { mode: 'forgot_phone', fullName, department, contactMethod, contactValue },
      });
      showSuccess('phone', contactMethod);
      phoneForm.reset();
    } catch (err) {
      alertBox.innerHTML = '<div class="alert error">' + escapeHtml(err.message) + '</div>';
    }
  });

  document.getElementById('newRequestBtn').addEventListener('click', () => {
    successBox.classList.add('hidden');
    recoverySteps.classList.remove('hidden');
    showMode('password');
  });
})();

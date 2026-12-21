(function () {
  var cfg = window.APP_CONFIG;
  var KEY = 'expense-dashboard-session';

  function call(action, extra) {
    var body = Object.assign({ action: action, password: sessionStorage.getItem(KEY) }, extra || {});
    return fetch(cfg.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // avoids a CORS preflight
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (!res.ok) throw new Error(res.error || 'Something went wrong.');
      return res;
    });
  }
  function login(pw) {
    sessionStorage.setItem(KEY, pw);
    return call('login').catch(function (e) { sessionStorage.removeItem(KEY); throw e; });
  }
  function loggedIn() { return !!sessionStorage.getItem(KEY); }
  function logout() { sessionStorage.removeItem(KEY); location.reload(); }

  var fmt = new Intl.NumberFormat(cfg.LOCALE, { style: 'currency', currency: cfg.CURRENCY,
                                                maximumFractionDigits: 0 });
  function money(n) { return fmt.format(n || 0); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  window.API = { call: call, login: login, loggedIn: loggedIn, logout: logout,
                 money: money, esc: esc, cfg: cfg };
})();

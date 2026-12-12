// 失败信息脱敏：Playwright 在请求失败时会打印完整请求头（含 cookie），落盘或进日志前必须处理
const SECRET = /\b(session|session_list|passport_app_access_token|_csrf_token|swp_csrf_token)=[^;\s\u001b]+/gi;

function redact(text) {
  return String(text)
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .map(line => /^\s*(?:-\s*)?(?:cookie|set-cookie|authorization):/i.test(line)
      ? line.replace(/^\s*(?:-\s*)?(?:cookie|set-cookie|authorization):.*$/i, m => m.replace(/:.*$/, ': [已隐藏]'))
      : line)
    .join('\n')
    .replace(SECRET, '$1=[已隐藏]');
}

module.exports = { redact };

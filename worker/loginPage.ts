/**
 * Self-contained sign-in page served by the Worker when a request has no valid
 * session. It loads no other assets, so the app shell and its scripts stay
 * behind the gate.
 */

export type LoginPageOptions = {
  configured: boolean;
  nonce: string;
};

const FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%233ddc97'/%3E%3Cpath d='M7 22 12.5 14l4.5 4L25 8' fill='none' stroke='%2304110b' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E";

export function loginPageHtml({ configured, nonce }: LoginPageOptions): string {
  const disabled = configured ? '' : ' disabled';
  const notice = configured
    ? ''
    : '<p class="notice" role="status">Sign-in is not configured on this Worker yet. Add the login secrets and redeploy.</p>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b0f14">
<meta name="color-scheme" content="dark">
<title>Rekha — Sign in</title>
<link rel="icon" href="${FAVICON}">
<style nonce="${nonce}">
  :root {
    --bg: #0b0f14;
    --panel: #11171e;
    --border: #1e2935;
    --text: #e6edf3;
    --muted: #8b98a5;
    --accent: #3ddc97;
    --danger: #f87171;
    --font: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid;
    place-items: center;
    padding: 20px;
    overflow: hidden;
    color: var(--text);
    font-family: var(--font);
    background:
      radial-gradient(900px 420px at 50% -10%, rgba(61, 220, 151, 0.1), transparent 65%),
      var(--bg);
    -webkit-font-smoothing: antialiased;
  }
  .login-card {
    width: min(100%, 360px);
    padding: 28px 24px 24px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.025), transparent 38%), var(--panel);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 24px;
  }
  .brand-mark {
    display: grid;
    place-items: center;
    flex: 0 0 auto;
    width: 38px;
    height: 38px;
    color: #04110b;
    border-radius: 10px;
    background: linear-gradient(135deg, #7bf0bb, var(--accent) 48%, #16a36a);
    box-shadow: 0 0 0 1px rgba(61, 220, 151, 0.25) inset, 0 7px 22px rgba(61, 220, 151, 0.18);
  }
  h1 { margin: 0; font-size: 16px; font-weight: 720; letter-spacing: -0.02em; }
  .brand p { margin: 2px 0 0; color: var(--muted); font-size: 11px; }
  label {
    display: block;
    margin-bottom: 7px;
    color: var(--muted);
    font-size: 11px;
    font-weight: 650;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  input {
    width: 100%;
    padding: 11px 12px;
    color: var(--text);
    font: inherit;
    font-size: 14px;
    border: 1px solid var(--border);
    border-radius: 9px;
    background: #0c1218;
    outline: none;
    transition: border-color 120ms ease, box-shadow 120ms ease;
  }
  input:focus {
    border-color: rgba(61, 220, 151, 0.55);
    box-shadow: 0 0 0 3px rgba(61, 220, 151, 0.12);
  }
  input:disabled { opacity: 0.5; }
  button {
    width: 100%;
    margin-top: 14px;
    padding: 11px 12px;
    color: #06140e;
    font: inherit;
    font-size: 13px;
    font-weight: 700;
    border: 0;
    border-radius: 9px;
    background: linear-gradient(180deg, #70edb6, var(--accent));
    box-shadow: 0 0 0 1px rgba(4, 17, 11, 0.15) inset, 0 8px 22px rgba(61, 220, 151, 0.16);
    cursor: pointer;
    transition: filter 120ms ease, transform 120ms ease;
  }
  button:hover:not(:disabled) { filter: brightness(1.04); }
  button:active:not(:disabled) { transform: translateY(1px); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  button:disabled { opacity: 0.55; cursor: default; }
  .notice {
    margin: 0 0 16px;
    padding: 10px 11px;
    color: #fde68a;
    font-size: 12px;
    line-height: 1.45;
    border: 1px solid rgba(251, 191, 36, 0.28);
    border-radius: 9px;
    background: rgba(251, 191, 36, 0.07);
  }
  .message {
    min-height: 18px;
    margin: 12px 0 0;
    color: var(--danger);
    font-size: 12px;
    line-height: 1.4;
  }
  .foot {
    margin: 18px 0 0;
    color: #5b6773;
    font-size: 10.5px;
    line-height: 1.4;
    text-align: center;
  }
</style>
</head>
<body>
<main>
  <form id="login-form" class="login-card" novalidate>
    <div class="brand">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
          <path d="M4 17.5 9.2 11l3.6 3.3L20 5.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path>
          <path d="M4 21h16" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".45"></path>
        </svg>
      </span>
      <div>
        <h1>Rekha</h1>
        <p>Private NSE charting</p>
      </div>
    </div>
    ${notice}
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" required autofocus${disabled}>
    <button id="submit" type="submit"${disabled}>Sign in</button>
    <p id="message" class="message" role="alert" aria-live="polite"></p>
    <p class="foot">Sign in to open the chart and sync drawings and wishlist.</p>
  </form>
</main>
<script nonce="${nonce}">
(function () {
  var form = document.getElementById('login-form');
  var input = document.getElementById('password');
  var button = document.getElementById('submit');
  var message = document.getElementById('message');
  if (!form || !input || !button || !message) return;

  function show(text) {
    message.textContent = text;
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (button.disabled) return;

    var password = input.value;
    if (!password) {
      show('Enter your password.');
      input.focus();
      return;
    }

    var label = button.textContent;
    button.disabled = true;
    button.textContent = 'Signing in…';
    show('');

    try {
      var response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ password: password }),
      });
      var body = null;
      try {
        body = await response.json();
      } catch (error) {
        body = null;
      }

      if (response.ok) {
        window.location.replace('/api/login');
        return;
      }

      show(
        (body && typeof body.message === 'string' && body.message) ||
          'Sign in failed (' + response.status + ').',
      );
    } catch (error) {
      show('Could not reach the server. Check your connection and try again.');
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  });
})();
</script>
</body>
</html>`;
}

import QRCode from 'qrcode';
import './theme.css';
import './host.css';

// Phones join through the address this booth page was opened with.
// Override with ?join=https://... if needed.
const joinUrl =
  new URLSearchParams(location.search).get('join') ?? `${location.origin}/play.html`;

const isLocal = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(new URL(joinUrl).hostname);

QRCode.toCanvas(document.getElementById('qr'), joinUrl, { width: 380, margin: 2 });
document.getElementById('join-url').textContent = joinUrl;
document.getElementById('warn').hidden = !isLocal;

/*
 * First-visit envelope intro (tachika).
 * - Shown once per browser, on whichever page the visitor lands on first; remembered in localStorage.
 *   If storage is blocked the intro is skipped, so it can never repeat on every page.
 * - ?envelope=1 replays it.
 * - Built entirely here: without JS nothing is shown. Any error removes it.
 * - role=dialog, focus moves to the button and returns afterwards; click, tap, Enter, Space or Esc closes it,
 *   and it closes by itself after a few seconds. Motion lives in CSS (transform and opacity only).
 */
(function () {
	'use strict';

	var KEY = 'TachikaEnvelopeSeen';
	var AUTO_CLOSE_MS = 9000;
	var replay = /[?&]envelope=1(&|$)/.test(window.location.search);

	var store = null;
	try {
		store = window.localStorage;
		store.setItem('__tachika_probe', '1');
		store.removeItem('__tachika_probe');
	} catch (e) {
		store = null;
	}
	if (!replay) {
		if (!store) return;
		try {
			if (store.getItem(KEY)) return;
		} catch (e) {
			return;
		}
	}

	var FACE =
		'<span class="letter-corner letter-corner--tl"></span><span class="letter-corner letter-corner--tr"></span>' +
		'<span class="letter-corner letter-corner--bl"></span><span class="letter-corner letter-corner--br"></span>' +
		'<p class="letter-kicker">Tachika</p>' +
		'<h2 class="letter-zh" lang="zh-CN"{ZH}><span class="letter-drop">\u597d</span>\u4e45\u4e0d\u89c1\uff0c\u6b22\u8fce\u56de\u6765\u3002</h2>' +
		'<div class="letter-fleuron"></div>' +
		'<p class="letter-ja" lang="ja"{JA}>\u304a\u4e45\u3057\u3076\u308a\u3067\u3059\u3001\u304a\u304b\u3048\u308a\u306a\u3055\u3044\u3002</p>' +
		'<p class="letter-en" lang="en"{EN}><span class="letter-drop">L</span>ong time no see. Welcome back.</p>' +
		'{BUTTON}';

	function face(real) {
		return FACE
			.replace('{ZH}', real ? ' id="envelope-intro-title"' : '')
			.replace('{JA}', real ? ' id="envelope-intro-ja"' : '')
			.replace('{EN}', real ? ' id="envelope-intro-en"' : '')
			.replace('{BUTTON}', real
				? '<button type="button" class="letter-enter">\u8fdb\u5165 \u00b7 <span lang="en">Enter</span></button>'
				: '<span class="letter-enter">\u8fdb\u5165 \u00b7 Enter</span>');
	}

	var ENVELOPE =
		'<div class="env">' +
		'<svg class="env-part env-back" viewBox="0 0 300 200" aria-hidden="true" focusable="false">' +
		'<defs><linearGradient id="envg-back" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5a1220"/><stop offset="1" stop-color="#330810"/></linearGradient></defs>' +
		'<rect x="1" y="1" width="298" height="198" rx="10" fill="url(#envg-back)" stroke="#b48a3a" stroke-width="1.5"/>' +
		'</svg>' +
		'<svg class="env-part env-front" viewBox="0 0 300 200" aria-hidden="true" focusable="false">' +
		'<defs><linearGradient id="envg-front" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8c2333"/><stop offset="1" stop-color="#5c1321"/></linearGradient></defs>' +
		'<path d="M1 14 L150 112 L299 14 V189 Q299 199 289 199 H11 Q1 199 1 189 Z" fill="url(#envg-front)" stroke="#b48a3a" stroke-width="1.5"/>' +
		'<g fill="none" stroke="#c9a45a" stroke-width="1" stroke-linecap="round" opacity="0.9">' +
		'<path d="M12 34 L150 124 L288 34"/>' +
		'<path d="M14 187 H286"/><path d="M14 183 H286" opacity="0.6"/>' +
		'<path d="M116 174 c12 -12 56 -12 68 0 M128 180 c8 -5 36 -5 44 0"/>' +
		'<path d="M14 187 c0 -10 8 -14 14 -10 c4 3 2 8 -2 8 M286 187 c0 -10 -8 -14 -14 -10 c-4 3 -2 8 2 8"/>' +
		'<path d="M30 60 c8 6 10 16 4 22 c-4 4 -10 1 -8 -4 M270 60 c-8 6 -10 16 -4 22 c4 4 10 1 8 -4"/>' +
		'</g>' +
		'<circle cx="150" cy="172" r="2.6" fill="#c9a45a"/>' +
		'</svg>' +
		'<div class="env-part env-flap" aria-hidden="true">' +
		'<svg class="flap-outside" viewBox="0 0 300 124" focusable="false">' +
		'<defs><linearGradient id="envg-flap" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a1d2d"/><stop offset="1" stop-color="#4e0f1b"/></linearGradient></defs>' +
		'<path d="M1 1 H299 L162 115 Q150 125 138 115 Z" fill="url(#envg-flap)" stroke="#b48a3a" stroke-width="1.5"/>' +
		'<g fill="none" stroke="#c9a45a" stroke-width="1" stroke-linecap="round" opacity="0.9">' +
		'<path d="M22 9 H278 L156 103 Q150 108 144 103 Z"/>' +
		'<path d="M150 18 c-16 0 -28 9 -44 9 c-9 0 -14 -6 -8 -10 c4 -2 8 1 6 4 M150 18 c16 0 28 9 44 9 c9 0 14 -6 8 -10 c-4 -2 -8 1 -6 4"/>' +
		'<path d="M150 26 c-6 8 -6 18 0 26 c6 -8 6 -18 0 -26 Z"/>' +
		'</g>' +
		'</svg>' +
		'<svg class="flap-inside" viewBox="0 0 300 124" focusable="false">' +
		'<defs><pattern id="envg-damask" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M10 3 c3 3 3 11 0 14 c-3 -3 -3 -11 0 -14 Z" fill="#c9a45a" opacity="0.35"/></pattern></defs>' +
		'<path d="M1 1 H299 L162 115 Q150 125 138 115 Z" fill="#ead6aa" stroke="#b48a3a" stroke-width="1.5"/>' +
		'<path d="M1 1 H299 L162 115 Q150 125 138 115 Z" fill="url(#envg-damask)"/>' +
		'</svg>' +
		'</div>' +
		'<div class="env-seal" aria-hidden="true"><span class="seal-half seal-left">T</span><span class="seal-half seal-right">T</span></div>' +
		'</div>';

	var root = null;
	var prevFocus = null;
	var timers = [];
	var closed = false;

	function onKey(e) {
		if (!root) return;
		var k = e.key;
		if (k === 'Escape' || k === 'Esc' || k === 'Enter' || k === ' ' || k === 'Spacebar') {
			e.preventDefault();
			close();
		} else if (k === 'Tab') {
			// the only control is the button: keep focus there, Enter/Esc still leave
			e.preventDefault();
			var b = root.querySelector('button.letter-enter');
			if (b) b.focus();
		}
	}

	function remove() {
		timers.forEach(function (t) { window.clearTimeout(t); });
		timers = [];
		document.removeEventListener('keydown', onKey, true);
		document.documentElement.classList.remove('envelope-open');
		if (root && root.parentNode) root.parentNode.removeChild(root);
		root = null;
		if (prevFocus && prevFocus !== document.body && document.contains(prevFocus) && prevFocus.focus) {
			try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
		}
	}

	function close() {
		if (closed || !root) return;
		closed = true;
		var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (reduced) {
			remove();
			return;
		}
		root.classList.add('is-closing');
		timers.push(window.setTimeout(remove, 480));
	}

	function open() {
		root = document.createElement('div');
		root.className = 'envelope-intro';
		root.setAttribute('role', 'dialog');
		root.setAttribute('aria-modal', 'true');
		root.setAttribute('aria-labelledby', 'envelope-intro-title');
		root.setAttribute('aria-describedby', 'envelope-intro-ja envelope-intro-en');
		root.innerHTML =
			'<div class="envelope-intro__veil"></div>' +
			'<div class="envelope-intro__stage">' +
			ENVELOPE +
			'<div class="env-letter">' +
			'<div class="letter-fold" aria-hidden="true">' +
			'<div class="letter-half letter-half--left"><div class="letter-face">' + face(false) + '</div></div>' +
			'<div class="letter-half letter-half--right"><div class="letter-clip"><div class="letter-face">' + face(false) + '</div></div><div class="letter-back"></div></div>' +
			'<div class="letter-crease"></div>' +
			'</div>' +
			'<div class="letter-face letter-face--real">' + face(true) + '</div>' +
			'</div>' +
			'</div>';
		root.addEventListener('click', close);
		prevFocus = document.activeElement;
		document.body.appendChild(root);
		document.documentElement.classList.add('envelope-open');
		document.addEventListener('keydown', onKey, true);
		var button = root.querySelector('button.letter-enter');
		if (button) {
			try { button.focus({ preventScroll: true }); } catch (e) { button.focus(); }
		}
		timers.push(window.setTimeout(close, AUTO_CLOSE_MS));
		// last resort: whatever happens, the page is never left behind an overlay
		timers.push(window.setTimeout(remove, AUTO_CLOSE_MS + 4000));
	}

	function start() {
		try {
			if (store) {
				try { store.setItem(KEY, String(Date.now())); } catch (e) { /* replay without storage */ }
			}
			open();
		} catch (err) {
			try { remove(); } catch (e) { /* ignore */ }
		}
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', start);
	} else {
		start();
	}
})();

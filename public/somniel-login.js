/* Somniel Login host adapter for PluTrade.
   The login panel, identity client, and account manager are loaded at runtime
   from the canonical Somniel modules (always latest, never copied here), so
   PluTrade automatically follows every Somniel Login change. This file only
   wires the panel to PluTrade; if the canonical modules cannot load, PluTrade
   keeps working exactly as before and the panel shows a retry message. */
(function () {
  'use strict';
  var APP = 'PluTrade';
  var APP_NAME = 'your PluTrade workspace';
  var KEY = 'plutrade.somniel';
  var FLOATING = false;
  var OPEN_SELECTORS = [];
  var BASE = 'https://marcusdhaynes.github.io/Somniel/somniel-login/v1/';
  var PORTAL = 'https://marcusdhaynes.github.io/Somniel/somniel-login/account/';
  var OWNER_APP = 'plutrade-live', OWNER_CALLBACK = 'https://plutrade.com/', RELAY = 'plutrade_oauth';
  var ownerAdapter = null, ownerControl = null, ownerReturn = null;
  var canonical = location.origin + location.pathname === OWNER_CALLBACK;
  var mirror = window.top === window && location.origin + location.pathname === 'https://marcusdhaynes.github.io/PluTrade/';
  if (mirror) RELAY = 'plutrade_pages_oauth';

  var panel = null, identityMod = null, accountMod = null, identity = null;
  var user = null, providers = {}, busy = false;
  var root = null, dialog = null, button = null;
  var listeners = new Set();
  var readyResolve;
  var ready = new Promise(function (r) { readyResolve = r; });

  /* Capture our OAuth return synchronously, before any app auth library can
     see the code. Only when this app started a Somniel sign-in (pending PKCE
     verifier present); other ?code= returns are left untouched. */
  var pending = null;
  try { pending = JSON.parse(sessionStorage.getItem(KEY + '.pkce.v1') || 'null'); } catch (e) {}
  var callbackCode = null, callbackError = false;
  try {
    var url = new URL(location.href);
    if (canonical && url.searchParams.has('shellagram_result') && url.searchParams.has('shellagram_state')) {
      ownerReturn = url.href;
    } else if (mirror && url.searchParams.has(RELAY)) {
      var nonce = url.searchParams.get(RELAY), code = url.searchParams.get('code');
      var match = pending && url.searchParams.getAll(RELAY).length === 1 && /^[-A-Za-z0-9_]{32}$/.test(nonce || '') && pending.nonce === nonce && /^[-A-Za-z0-9_]{43}$/.test(pending.verifier || '') && Number.isFinite(pending.time) && Date.now() - pending.time >= 0 && Date.now() - pending.time < 600000;
      if (match) {
        sessionStorage.removeItem(KEY+'.pkce.v1');
        if (url.searchParams.getAll('code').length===1 && code && code.length<=2048 && !url.searchParams.has('error')) callbackCode=code;
        else callbackError=true;
      } else { pending=null;callbackError=true; }
      for (var k of [RELAY,'code','error','error_description']) url.searchParams.delete(k);
      history.replaceState(null,'',url.pathname+url.search+url.hash);
    } else if (canonical && url.searchParams.has(RELAY)) {
      var nonce = url.searchParams.get(RELAY), relayCode = url.searchParams.get('code');
      var relayValid = pending && pending.nonce === nonce && /^[-A-Za-z0-9_]{32}$/.test(nonce || '') &&
        /^[-A-Za-z0-9_]{43}$/.test(pending.verifier || '') && Date.now() - pending.time >= 0 &&
        Date.now() - pending.time < 600000 && url.searchParams.getAll(RELAY).length === 1;
      if (relayValid) {
        if (!url.searchParams.has('error') && relayCode && relayCode.length <= 2048 && url.searchParams.getAll('code').length === 1) callbackCode = relayCode;
        else callbackError = true;
        for (var k of [RELAY,'code','error','error_description']) url.searchParams.delete(k);
        history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } else if (!mirror && pending && !pending.nonce && url.searchParams.has('code')) {
      callbackCode = url.searchParams.get('code');
      url.searchParams.delete('code');
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    } else if (!mirror && pending && !pending.nonce && url.searchParams.has('error')) {
      callbackError = true;
      url.searchParams.delete('error');
      url.searchParams.delete('error_description');
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  } catch (e) {}

  function encode(bytes) {
    return btoa(String.fromCharCode.apply(null, Array.from(bytes)))
      .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }
  function status(text) {
    var el = root && root.querySelector('#accountInlineStatus');
    if (el) el.textContent = text || '';
  }
  function keepConsent() {
    try { return localStorage.getItem('somniel.keepSignedIn.v1') === '1'; } catch (e) { return false; }
  }
  function emit() {
    var detail = { user: user ? { id: user.id, email: user.email || '' } : null };
    listeners.forEach(function (f) { try { f(detail); } catch (e) {} });
    window.dispatchEvent(new CustomEvent('somniel-login-change', { detail: detail }));
    if (button) button.textContent = user ? 'Somniel Account' : 'Somniel Login';
  }
  function applyKeep() {
    var box = root && root.querySelector('#keepSignedIn');
    var keep = box ? box.checked : keepConsent();
    try {
      if (keep) localStorage.setItem('somniel.keepSignedIn.v1', '1');
      else localStorage.removeItem('somniel.keepSignedIn.v1');
    } catch (e) {}
    if (identity && identityMod) {
      if (keep) identity.useStorage(localStorage, identityMod.SHARED_SESSION_KEY);
      else if (identity.sessionKey === identityMod.SHARED_SESSION_KEY) {
        identity.useStorage(sessionStorage, KEY + '.session.v1');
      }
    }
  }
  async function loadModules() {
    if (panel && identity) return true;
    try {
      var bust = '?load=' + Date.now();
      var mods = await Promise.all([
        import(BASE + 'panel.mjs' + bust),
        import(BASE + 'identity.mjs' + bust),
        import(BASE + 'account-manager.mjs' + bust)
      ]);
      panel = mods[0]; identityMod = mods[1]; accountMod = mods[2];
      if (typeof panel.mountSomnielLogin !== 'function' ||
          typeof identityMod.SomnielIdentity !== 'function') throw Error('Incompatible Somniel Login');
      var keep = keepConsent();
      identity = new identityMod.SomnielIdentity(undefined, undefined,
        keep ? localStorage : sessionStorage,
        { sessionKey: keep ? identityMod.SHARED_SESSION_KEY : KEY + '.session.v1' });
      if (canonical) {
        try {
          var ownerModules = await Promise.all([import(BASE+'direct-owner-consent-client.mjs'+bust),import(BASE+'shellagram-owner-consent-config.mjs'+bust)]);
          var cfg = ownerModules[1].qualifiedShellagramOwnerConsent(OWNER_APP,OWNER_CALLBACK);
          if (cfg) ownerAdapter = ownerModules[0].createDirectOwnerConsentAdapter({identity:identity,storage:sessionStorage,appId:OWNER_APP,...cfg,postLaunch:function({action,launch}){
            var f=document.createElement('form');f.method='POST';f.action=action;f.target='_top';
            var i=document.createElement('input');i.type='hidden';i.name='launch';i.value=launch;f.append(i);document.body.append(f);f.submit();
          }});
        } catch(e) {}
      }
      return true;
    } catch (e) {
      panel = null; identity = null;
      return false;
    }
  }
  function ensureRoot() {
    if (!root) {
      root = document.createElement('section');
      root.id = KEY.replace(/\./g, '-') + '-mount';
      root.setAttribute('aria-live', 'polite');
    }
    return root;
  }
  function renderFallback() {
    ensureRoot();
    root.removeAttribute('data-somniel-login');
    root.innerHTML = '';
    var p = document.createElement('p');
    p.textContent = 'Somniel Login could not load. ' + APP + ' still works without it. ' +
      'Check your connection and try again, or open your Somniel account page.';
    var retry = document.createElement('button');
    retry.type = 'button'; retry.textContent = 'Try Again';
    retry.onclick = function () { init(); };
    var link = document.createElement('a');
    link.href = PORTAL; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = 'Open Somniel Account';
    root.append(p, retry, document.createElement('br'), link);
  }
  function wire() {
    root.querySelectorAll('[data-provider-id]').forEach(function (b) {
      b.addEventListener('click', function (event) { return startProvider(b,event); });
    });
    var box = root.querySelector('#keepSignedIn');
    if (box) box.addEventListener('change', applyKeep);
  }
  async function render() {
    if (!panel || !identity) { renderFallback(); return; }
    ensureRoot();
    if (!root.hasAttribute('data-somniel-login')) {
      var mounted=panel.mountSomnielLogin(root, { appName: APP_NAME, compact: true, inlineAccount: true, shellagramConsent:ownerAdapter?{officialOwnerApprovalReady:true,startOfficialOwnerApproval:args=>ownerAdapter.afterPkce(args)}:null });
      ownerControl=mounted?.shellagramConsent;
      wire();
    }
    var box = root.querySelector('#keepSignedIn');
    if (box) box.checked = keepConsent();
    if (user) {
      var username = '';
      try { username = await accountMod.readUsername(identity, user.id); } catch (e) {}
      try {
        panel.showSomnielAccount(root, {
          identity: identity, user: user, username: username,
          providers: providers, onSignOut: signOut
        });
        return;
      } catch (e) { /* fall through to sign-in view */ }
    }
    panel.showSomnielSignIn(root);
    if (panel.applyProviderAvailability) panel.applyProviderAvailability(root, providers, busy);
  }
  async function startProvider(b,event) {
    if (busy || !identity) return;
    var info = (panel.PROVIDERS || []).find(function (p) { return p.id === b.dataset.providerId; });
    var provider = info && info.auth;
    if (!provider || providers[provider] !== true) {
      status('That sign-in option is not configured yet.');
      return;
    }
    var requested=ownerControl?.takeIntent(provider,event)===true;
    busy = true;
    if (panel.applyProviderAvailability) panel.applyProviderAvailability(root, providers, true);
    try {
      if (mirror) { providers = await identity.providers(); if (providers[provider] !== true) throw Error('That sign-in option is not configured yet.'); }
      applyKeep();
      status('Opening secure sign-in…');
      var verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
      var challenge = encode(new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
      if(canonical || mirror){
        var nonce=encode(crypto.getRandomValues(new Uint8Array(24)));
        var optedIn=ownerAdapter?.capture({requested,provider,challenge})===true;
        sessionStorage.setItem(KEY+'.pkce.v1',JSON.stringify({verifier,nonce,provider,time:Date.now()}));
        var params=new URLSearchParams({[RELAY]:'1',origin:location.origin,nonce,provider,challenge});
        if(optedIn&&provider==='custom:telegram')params.set('owner_consent','1');
        location.assign(PORTAL+'#'+params.toString());
      }else{
        sessionStorage.setItem(KEY+'.pkce.v1',JSON.stringify({verifier,time:Date.now()}));
        location.assign(identityMod.oauthURL(provider, location.origin + location.pathname, challenge));
      }
    } catch (e) {
      busy = false;
      status((e && e.message) || 'Sign-in could not start.');
      if (panel.applyProviderAvailability) panel.applyProviderAvailability(root, providers, false);
    }
  }
  async function refreshUser() {
    user = (identity && identity.signedIn) ? await identity.getUser() : null;
    emit();
    await render();
  }
  async function signOut() {
    ownerAdapter?.clear();
    var shared = identity && identityMod && identity.sessionKey === identityMod.SHARED_SESSION_KEY;
    try { if (identity) await identity.signOut(); } catch (e) {}
    if (shared) { try { localStorage.removeItem(identityMod.SHARED_SESSION_KEY); } catch (e) {} }
    user = null;
    emit();
    await render();
    status('Signed out.');
  }
  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = KEY.replace(/\./g, '-') + '-dialog';
    dialog.setAttribute('aria-label', 'Somniel Login');
    dialog.style.cssText = 'width:min(680px,calc(100vw - 24px));max-height:calc(100dvh - 24px);' +
      'overflow:auto;border:0;padding:0;background:transparent';
    var close = document.createElement('button');
    close.type = 'button'; close.textContent = '✕ Close';
    close.style.cssText = 'display:block;margin:0 0 8px auto;padding:8px 14px;border-radius:999px;' +
      'border:1px solid #57618c;background:#20294b;color:#f5f4ff;cursor:pointer;font:inherit';
    close.onclick = function () { dialog.close(); };
    dialog.append(close, ensureRoot());
    dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
    document.body.append(dialog);
    return dialog;
  }
  function openDialog() {
    ensureDialog();
    if (root.parentNode !== dialog) dialog.append(root);
    if (!dialog.open) dialog.showModal();
    render();
  }
  function mountInto(el) {
    if (!el) return;
    el.append(ensureRoot());
    render();
  }
  function buildUi() {
    if (!document.body) return;
    if (FLOATING && !button) {
      button = document.createElement('button');
      button.type = 'button';
      button.id = KEY.replace(/\./g, '-') + '-button';
      button.textContent = user ? 'Somniel Account' : 'Somniel Login';
      button.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:9999;padding:9px 16px;' +
        'border-radius:999px;border:1px solid #57618c;background:#20294bee;color:#f5f4ff;' +
        'cursor:pointer;font:600 13px system-ui,sans-serif;box-shadow:0 4px 18px #0006';
      button.onclick = openDialog;
      document.body.append(button);
    }
    if (OPEN_SELECTORS.length) {
      document.addEventListener('click', function (e) {
        var hit = e.target && e.target.closest && e.target.closest(OPEN_SELECTORS.join(','));
        if (!hit) return;
        e.preventDefault();
        e.stopPropagation();
        openDialog();
      }, true);
    }
  }
  async function init() {
    var ok = await loadModules();
    if (!ok) { renderFallback(); readyResolve(false); return false; }
    ensureRoot();
    await render();
    identity.providers().then(function (p) {
      providers = p;
      if (!user) render();
    }).catch(function () {});
    try {
      if(ownerReturn){
        var restored=await identity.restore().catch(()=>false);
        if(restored&&ownerAdapter)await ownerAdapter.completeOwnerReturn(ownerReturn);
        var cleaned=new URL(location.href);
        for(var k of ['shellagram_result','shellagram_state'])cleaned.searchParams.delete(k);
        history.replaceState(null,'',cleaned.pathname+cleaned.search+cleaned.hash);
        ownerReturn=null;
        if(restored)await refreshUser();
      } else if (callbackCode && pending && pending.verifier) {
        await identity.exchangeCode(callbackCode, pending.verifier);
        sessionStorage.removeItem(KEY + '.pkce.v1');
        callbackCode = null;
        var ownerResult=await ownerAdapter?.afterPkce({provider:pending.provider,verifier:pending.verifier,verifiedSignIn:true});
        if(ownerResult?.kind==='approval-pending'){readyResolve(true);return true;}
        await refreshUser();
        if (FLOATING || OPEN_SELECTORS.length) openDialog();
      } else if (callbackError) {
        ownerAdapter?.clear();
        if (!mirror) sessionStorage.removeItem(KEY + '.pkce.v1');
        callbackError = false;
        await render();
        status('Sign-in could not be completed. Please try again.');
        if (FLOATING || OPEN_SELECTORS.length) openDialog();
      } else if (await identity.restore().catch(function () { return false; })) {
        await refreshUser();
      }
    } catch (e) {
      ownerAdapter?.clear();
      user = null;
      emit();
      await render();
      status('Your sign-in could not be completed. Please try again.');
    }
    readyResolve(true);
    return true;
  }

  window.PluTradeSomniel = {
    ready: ready,
    open: openDialog,
    mountInto: mountInto,
    user: function () { return user ? { id: user.id, email: user.email || '' } : null; },
    token: async function () {
      await ready;
      if (!identity) throw Error('Somniel Login is unavailable right now.');
      return identity.authenticatedToken();
    },
    signOut: signOut,
    onChange: function (f) {
      listeners.add(f);
      return function () { listeners.delete(f); };
    }
  };

  // Notify an already-open Cloud Sync panel if the deferred adapter arrived late.
  window.dispatchEvent(new CustomEvent('plutrade-somniel-adapter-ready'));

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildUi);
  } else {
    buildUi();
  }
  init();
})();

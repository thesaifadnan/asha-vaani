// Voice engine: speech in (browser or cloud) and speech out (device or cloud).
// Cloud recording uses silence detection: it measures the room's noise floor,
// waits for speech, and stops automatically after ~1.5 s of silence.
window.Voice = (() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let caps = null, active = null, audioEl = null;
  const opts = { lang: () => 'hi', inMode: 'auto', outMode: 'auto', rate: 0.95, onLevel: () => {}, onInterim: () => {}, onState: () => {}, onNoise: () => {} };

  const cloudIn = () => opts.inMode === 'cloud' || (opts.inMode === 'auto' && caps?.speechToText?.engine === 'openai');
  const cloudOut = () => opts.outMode === 'cloud' || (opts.outMode === 'auto' && caps?.textToSpeech?.engine === 'openai');
  const canListen = () => !!SR || (!!navigator.mediaDevices?.getUserMedia && !!window.MediaRecorder && caps?.speechToText?.engine === 'openai');

  // ---------- speech out ----------
  function stopSpeaking() { try { speechSynthesis.cancel(); } catch {} if (audioEl) { audioEl.pause(); audioEl = null; } }
  async function speak(text, L) {
    stopSpeaking();
    if (opts.outMode === 'off' || !text) return;
    opts.onState('speaking');
    try {
      if (cloudOut()) {
        try { await speakCloud(text); return; } catch (e) { console.warn('cloud voice failed, using device voice', e); }
      }
      await speakDevice(text, L);
    } finally { opts.onState('idle'); }
  }
  async function speakCloud(text) {
    const r = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, lang: opts.lang() }) });
    if (!r.ok) throw new Error('tts ' + r.status);
    const url = URL.createObjectURL(await r.blob());
    await new Promise((done) => { audioEl = new Audio(url); audioEl.playbackRate = Math.max(0.8, opts.rate); audioEl.onended = audioEl.onerror = done; audioEl.play().catch(done); });
    URL.revokeObjectURL(url);
  }
  function speakDevice(text, L) {
    return new Promise((done) => {
      if (!('speechSynthesis' in window)) return done();
      const u = new SpeechSynthesisUtterance(text.replace(/[✅✔✖⚠️📝]/g, '')); u.lang = L.tts; u.rate = opts.rate;
      const voices = speechSynthesis.getVoices();
      const v = voices.find((x) => x.lang.replace('_', '-') === L.tts && /google|female|lekha|kalpana|swara/i.test(x.name)) || voices.find((x) => x.lang.replace('_', '-').startsWith(L.tts.slice(0, 2)));
      if (v) u.voice = v;
      const t = setTimeout(done, 4000 + text.length * 120);
      u.onend = u.onerror = () => { clearTimeout(t); done(); };
      speechSynthesis.speak(u);
    });
  }

  // ---------- speech in ----------
  function listen(L) {
    stopSpeaking();
    if (active) { active.stop(); return Promise.resolve(null); }
    return cloudIn() ? listenCloud(L).catch((e) => { console.warn('cloud STT failed, falling back', e); if (SR) return listenBrowser(L); throw e; }) : listenBrowser(L);
  }

  function listenBrowser(L) {
    return new Promise((resolve, reject) => {
      if (!SR) return reject(new Error('unsupported'));
      const rec = new SR(); rec.lang = L.rec; rec.interimResults = true; rec.maxAlternatives = 1;
      let final = '', err = null;
      active = { stop: () => rec.stop() };
      rec.onstart = () => opts.onState('listening');
      rec.onresult = (e) => { let interim = ''; final = ''; for (const r of e.results) (r.isFinal ? (final += r[0].transcript) : (interim += r[0].transcript)); opts.onInterim(interim || final); };
      rec.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') err = e.error; };
      rec.onend = () => { active = null; opts.onState('idle'); if (err && !final) reject(new Error(err)); else resolve(final.trim()); };
      rec.start();
    });
  }

  async function listenCloud(L) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an);
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = []; mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const buf = new Float32Array(an.fftSize);
    let floor = 0, samples = 0, spoke = false, lastVoice = 0, raf;
    const t0 = performance.now();
    const finished = new Promise((res) => (mr.onstop = res));
    const stop = () => { if (mr.state !== 'inactive') mr.stop(); };
    active = { stop };
    mr.start(250); opts.onState('listening');
    const tick = () => {
      an.getFloatTimeDomainData(buf);
      const rms = Math.sqrt(buf.reduce((a, x) => a + x * x, 0) / buf.length);
      const now = performance.now();
      if (now - t0 < 400) { floor = (floor * samples + rms) / ++samples; }            // calibrate noise floor
      else {
        const thr = Math.max(0.02, floor * 2.5);
        if (rms > thr) { spoke = true; lastVoice = now; }
        if (floor > 0.06) opts.onNoise(true);
        if (spoke && now - lastVoice > 1500) return stop();                              // silence after speech
        if (!spoke && now - t0 > 7000) return stop();                                    // never spoke
        if (now - t0 > 20000) return stop();                                             // hard cap
      }
      opts.onLevel(Math.min(1, rms / 0.25));
      raf = requestAnimationFrame(tick);
    };
    tick();
    await finished;
    cancelAnimationFrame(raf); stream.getTracks().forEach((t) => t.stop()); ctx.close(); active = null; opts.onLevel(0);
    opts.onState('thinking');
    try {
      if (!spoke) return '';
      const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
      const r = await fetch('/api/transcribe?lang=' + opts.lang(), { method: 'POST', headers: { 'content-type': blob.type }, body: blob });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'transcription failed');
      opts.onInterim(j.text);
      return j.text;
    } finally { opts.onState('idle'); }
  }

  return {
    opts, canListen, listen, speak, stopSpeaking,
    setCaps: (c) => (caps = c),
    isListening: () => !!active,
    engines: () => ({ input: cloudIn() ? 'cloud' : SR ? 'browser' : 'none', output: opts.outMode === 'off' ? 'off' : cloudOut() ? 'cloud' : 'device' }),
  };
})();

/* Fake YouTube IFrame API for browser tests: records calls, advances time while playing. */
  window.__yt = { calls: [], state: -1, time: 0 };
  window.YT = { Player: function (el, opts) {
    const f = document.createElement('iframe'); f.className = 'fake-yt'; f.src = 'about:blank';
    f.style.cssText = 'width:100%;height:100%;border:0;background:#200'; el.replaceWith(f);
    const y = window.__yt; let iv = null;
    const set = (s) => { y.state = s; opts.events.onStateChange({ data: s }); clearInterval(iv); if (s === 1) iv = setInterval(() => (y.time += 0.25), 250); };
    Object.assign(this, {
      loadVideoById: (o) => { y.calls.push(['load', o.videoId]); y.time = o.startSeconds || 0; setTimeout(() => set(1), 30); },
      cueVideoById: (o) => { y.calls.push(['cue', o.videoId]); set(5); },
      playVideo: () => set(1), pauseVideo: () => { if (y.state === 1) set(2); }, seekTo: (t) => { y.time = t; },
      getPlayerState: () => y.state, getCurrentTime: () => y.time, getDuration: () => 285,
    });
    setTimeout(() => opts.events.onReady(), 10);
  } };
  setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0);

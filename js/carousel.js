/* ==========================================================================
   Fotogalerie v kartách voucherů
   – automatické prolínání každých 5 s, šipky, tečky, tažení prstem
   – pauza při najetí myší / fokusu, mimo obrazovku a ve skryté záložce
   ========================================================================== */
(function () {
  'use strict';

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  document.querySelectorAll('[data-carousel]').forEach(function (root, index) {
    var slides = Array.prototype.slice.call(root.querySelectorAll('.carousel__slide'));
    if (slides.length < 2) return;

    var interval = parseInt(root.getAttribute('data-interval') || '5000', 10);
    var dotsWrap = root.querySelector('.carousel__dots');
    var current = 0;
    var timer = null;
    var hovered = false;
    var focused = false;
    // bez IntersectionObserveru se galerie bere jako viditelná hned
    var visible = !('IntersectionObserver' in window);
    var firstRun = true;

    var dots = slides.map(function (slide, i) {
      var dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'carousel__dot';
      dot.setAttribute('aria-label', 'Fotka ' + (i + 1) + ' z ' + slides.length);
      dot.addEventListener('click', function () { go(i); restart(); });
      dotsWrap.appendChild(dot);
      return dot;
    });

    function go(n) {
      slides[current].classList.remove('is-active');
      slides[current].setAttribute('aria-hidden', 'true');
      dots[current].classList.remove('is-active');
      dots[current].removeAttribute('aria-current');
      current = (n + slides.length) % slides.length;
      slides[current].classList.add('is-active');
      slides[current].removeAttribute('aria-hidden');
      dots[current].classList.add('is-active');
      dots[current].setAttribute('aria-current', 'true');
      hydrate(slides[current]);
      // další fotku načíst předem, ale až když je galerie na obrazovce
      if (visible) hydrate(slides[(current + 1) % slides.length]);
    }
    // skryté fotky mají adresu v data-src, aby nebrzdily první načtení stránky
    function hydrate(img) {
      var src = img.getAttribute('data-src');
      if (!src) return;
      img.src = src;
      img.removeAttribute('data-src');
    }

    function stop() { clearTimeout(timer); timer = null; }
    function schedule() {
      if (timer || hovered || focused || !visible || document.hidden || reduceMotion) return;
      // karty se nepřepínají všechny naráz
      var delay = interval + (firstRun ? index * 1200 : 0);
      firstRun = false;
      timer = setTimeout(function () { timer = null; go(current + 1); schedule(); }, delay);
    }
    function restart() { stop(); schedule(); }

    root.querySelector('.carousel__btn--prev').addEventListener('click', function () { go(current - 1); restart(); });
    root.querySelector('.carousel__btn--next').addEventListener('click', function () { go(current + 1); restart(); });

    root.addEventListener('mouseenter', function () { hovered = true; stop(); });
    root.addEventListener('mouseleave', function () { hovered = false; schedule(); });
    root.addEventListener('focusin', function (e) {
      // pauza jen při ovládání klávesnicí (po kliknutí myší se pokračuje)
      var keyboard = true;
      try { keyboard = e.target.matches(':focus-visible'); } catch (err) { /* starší prohlížeče */ }
      if (!keyboard) return;
      focused = true;
      stop();
    });
    root.addEventListener('focusout', function (e) {
      if (root.contains(e.relatedTarget)) return; // fokus zůstává v galerii
      focused = false;
      schedule();
    });

    // Tažení prstem na mobilu
    var startX = null;
    var startY = null;
    root.addEventListener('touchstart', function (e) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    }, { passive: true });
    root.addEventListener('touchend', function (e) {
      if (startX === null) return;
      var dx = e.changedTouches[0].clientX - startX;
      var dy = e.changedTouches[0].clientY - startY;
      startX = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        go(current + (dx < 0 ? 1 : -1));
        restart();
      }
    }, { passive: true });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        if (visible) { hydrate(slides[(current + 1) % slides.length]); firstRun = true; schedule(); } else stop();
      }, { threshold: 0.35 }).observe(root);
    }
    document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else schedule(); });

    slides.forEach(function (s, i) { if (i !== 0) s.setAttribute('aria-hidden', 'true'); });
    go(0);
    schedule();
  });
})();

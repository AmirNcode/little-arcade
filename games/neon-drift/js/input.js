/* NEON DRIFT — input.js
 * Unified pointer + keyboard input. THE core pillar: the world only advances
 * while the player is "engaged" (pointer held down, or a steering key held).
 * Releasing = instant pause. Uses Pointer Events (covers touch + mouse).
 * Attaches to window.NEON.input.
 */
(function () {
  "use strict";
  var NEON = (window.NEON = window.NEON || {});

  var input = {
    down: false, // pointer currently pressed
    x: 0, // pointer x in logical (css) px, relative to surface
    y: 0,
    keyLeft: false,
    keyRight: false,
    _el: null,
    _pending: { overdrive: false, pause: false, confirm: false },
    _gestureCb: null,
  };

  // True when the simulation should run (see design pillar).
  input.engaged = function () {
    return input.down || input.keyLeft || input.keyRight;
  };

  // Target x when steering by pointer, else null (keyboard uses steerDir).
  input.steerX = function () {
    return input.down ? input.x : null;
  };

  input.steerDir = function () {
    return (input.keyRight ? 1 : 0) - (input.keyLeft ? 1 : 0);
  };

  // Edge-triggered actions. Returns true once, then clears.
  input.takeAction = function (name) {
    if (input._pending[name]) {
      input._pending[name] = false;
      return true;
    }
    return false;
  };

  // Register a one-shot callback fired on the very first user gesture
  // (used to unlock WebAudio, which browsers gate behind a gesture).
  input.onFirstGesture = function (fn) {
    input._gestureCb = fn;
  };
  function fireGesture() {
    if (input._gestureCb) {
      try {
        input._gestureCb();
      } catch (e) {}
      input._gestureCb = null;
    }
  }

  function localX(clientX) {
    var el = input._el;
    if (!el) return clientX;
    var r = el.getBoundingClientRect();
    return clientX - r.left;
  }
  function localY(clientY) {
    var el = input._el;
    if (!el) return clientY;
    var r = el.getBoundingClientRect();
    return clientY - r.top;
  }

  function onDown(e) {
    // Only react to the primary pointer / left mouse button.
    if (e.button != null && e.button > 0) return;
    input.down = true;
    input.x = localX(e.clientX);
    input.y = localY(e.clientY);
    fireGesture();
    if (e.cancelable) e.preventDefault();
    if (input._el && input._el.setPointerCapture && e.pointerId != null) {
      try {
        input._el.setPointerCapture(e.pointerId);
      } catch (err) {}
    }
  }
  function onMove(e) {
    if (!input.down) return;
    input.x = localX(e.clientX);
    input.y = localY(e.clientY);
    if (e.cancelable) e.preventDefault();
  }
  function onUp(e) {
    input.down = false;
    if (e && e.cancelable) e.preventDefault();
  }

  function onKeyDown(e) {
    switch (e.key) {
      case "ArrowLeft":
      case "a":
      case "A":
        input.keyLeft = true;
        fireGesture();
        break;
      case "ArrowRight":
      case "d":
      case "D":
        input.keyRight = true;
        fireGesture();
        break;
      case " ":
      case "Spacebar":
        input._pending.overdrive = true;
        fireGesture();
        e.preventDefault();
        break;
      case "p":
      case "P":
        input._pending.pause = true;
        break;
      case "Enter":
        input._pending.confirm = true;
        fireGesture();
        break;
      default:
        return;
    }
  }
  function onKeyUp(e) {
    switch (e.key) {
      case "ArrowLeft":
      case "a":
      case "A":
        input.keyLeft = false;
        break;
      case "ArrowRight":
      case "d":
      case "D":
        input.keyRight = false;
        break;
    }
  }

  // Release everything when focus/visibility is lost — this is a pause.
  function releaseAll() {
    input.down = false;
    input.keyLeft = false;
    input.keyRight = false;
  }

  input.attach = function (el) {
    input._el = el;
    // Pointer events unify touch + mouse. touch-action:none set in CSS.
    el.addEventListener("pointerdown", onDown, { passive: false });
    el.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp, { passive: false });
    window.addEventListener("pointercancel", onUp, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", releaseAll);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) releaseAll();
    });
  };

  input.releaseAll = releaseAll;
  NEON.input = input;
})();

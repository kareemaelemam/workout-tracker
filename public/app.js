/* =========================================================
   app.js - client-side JavaScript for Reps&Habits
   1. Dark/light theme toggle (remembered with localStorage)
   2. "Are you sure?" confirmation before deleting
   3. Progressive-overload hint on the Log a Workout form
   ========================================================= */

(function () {
  var THEME_KEY = "site-theme";
  var toggle = document.getElementById("theme-toggle");

  // ---------- 1. Theme ----------
  function savedTheme() {
    try {
      return localStorage.getItem(THEME_KEY);
    } catch (e) {
      return null; // storage blocked: just use the default theme
    }
  }

  function applyTheme(theme) {
    document.body.classList.toggle("dark_mode", theme === "dark");
    if (toggle) toggle.textContent = theme === "dark" ? "Light mode" : "Dark mode";
  }

  applyTheme(savedTheme());

  if (toggle) {
    toggle.addEventListener("click", function () {
      var next = document.body.classList.contains("dark_mode") ? "light" : "dark";
      applyTheme(next);
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch (e) {}
    });
  }

  // ---------- 2. Delete confirmations ----------
  // Any form with a data-confirm attribute asks first.
  var confirmForms = document.querySelectorAll("form[data-confirm]");
  for (var i = 0; i < confirmForms.length; i++) {
    confirmForms[i].addEventListener("submit", function (e) {
      if (!window.confirm(this.getAttribute("data-confirm"))) {
        e.preventDefault();
      }
    });
  }

  // ---------- 3. Overload suggestion ----------
  // When the user picks/types an exercise, ask the server what
  // weight to try next and show it under the field.
  var exercise = document.getElementById("exercise");
  var hint = document.getElementById("suggest-hint");
  if (exercise && hint) {
    var lookup = function () {
      var name = exercise.value.trim();
      if (!name) {
        hint.textContent = "";
        return;
      }
      fetch("/api/suggest?exercise=" + encodeURIComponent(name))
        .then(function (r) {
          return r.json();
        })
        .then(function (data) {
          hint.textContent = data.message || "";
        })
        .catch(function () {
          hint.textContent = "";
        });
    };
    exercise.addEventListener("change", lookup);
    exercise.addEventListener("blur", lookup);
    lookup();
  }
})();

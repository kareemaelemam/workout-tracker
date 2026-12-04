/* =========================================================
   server.js  -  Reps&Habits (final project)
   A workout + habit tracker built with Node, Express, and MySQL.

   PAGES
     Public:        /  (home), /register, /login
     Logged in only: /dashboard, /workouts/new, /workouts (history),
                     /habits, /profile

   LOGIN / SESSIONS
     - Passwords are hashed with bcrypt and stored in MySQL.
     - On login the user's id + username are saved in req.session.
     - The session cookie has no expiry date, so it lasts until the
       browser is closed (or the user clicks Logout).
     - requireLogin() blocks every protected page AND every
       create/update/delete request when nobody is logged in.

   CRUD (both done by logged-in users only, on their own rows only)
     - Workouts: create, read (history), update, delete
     - Habits:   create, read, update, delete (+ check-in button)
   ========================================================= */

require("dotenv").config();
const express = require("express");
const bcrypt = require("bcryptjs");
const mysql = require("mysql2");
const session = require("express-session");
const path = require("path");

const app = express();
const PORT = 3000;
const SALT_ROUNDS = 10;

// Parse form submissions and serve CSS/JS from the /public folder.
// (Only /public is served, so server.js and .env are never exposed.)
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

// ---------------------------------------------------------
// Session setup. No maxAge on the cookie => it is a "session
// cookie" that the browser deletes when it is closed.
// ---------------------------------------------------------
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, secure: false },
  })
);

// ---------------------------------------------------------
// Database connection pool (promise version so we can use
// async/await). dateStrings makes DATE columns come back as
// plain "YYYY-MM-DD" text.
// ---------------------------------------------------------
const db = mysql
  .createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 5,
    dateStrings: true,
    // MySQL 8 logs in with caching_sha2_password. Newer mysql2 versions refuse
    // to fetch the server's key over a non-TLS connection unless this is set.
    // Safe here because MySQL is on localhost (the password never leaves this computer).
    allowPublicKeyRetrieval: true,
  })
  .promise();

// Create the tables on startup if they don't exist yet.
async function initTables() {
  await db.query(`CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    email VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS workouts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    exercise VARCHAR(100) NOT NULL,
    weight DECIMAL(6,2) NOT NULL DEFAULT 0,
    reps INT NOT NULL,
    sets INT NOT NULL,
    workout_date DATE NOT NULL,
    notes VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS habits (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    goal_per_week INT NOT NULL DEFAULT 3,
    check_ins INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
}

// =========================================================
// HELPERS
// =========================================================

// Escape user-supplied text before putting it in HTML (prevents XSS).
function esc(value) {
  return String(value === null || value === undefined ? "" : value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

// Wrap async route handlers so a thrown error goes to the error handler.
const ah = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// Store a one-time message that is shown on the next page load.
function flash(req, type, msg) {
  req.session.flash = { type: type, msg: msg };
}

// Middleware: only let logged-in users through. Everyone else is
// sent to the login page with a message. Used on protected pages
// AND on all create/update/delete routes.
function requireLogin(req, res, next) {
  if (!req.session.user) {
    flash(req, "error", "You must be logged in to do that.");
    return res.redirect("/login");
  }
  next();
}

// Shared page layout: header (with the logged-in user's name),
// navigation, flash message, and footer.
function layout(req, title, body) {
  const user = req.session && req.session.user;

  // One-time flash message (success/error), then clear it.
  let flashHtml = "";
  if (req.session && req.session.flash) {
    const f = req.session.flash;
    delete req.session.flash;
    flashHtml = `<div class="flash ${esc(f.type)}">${esc(f.msg)}</div>`;
  }

  // Links differ depending on whether someone is logged in.
  const links = user
    ? [
        ["/", "Home"],
        ["/dashboard", "Dashboard"],
        ["/workouts/new", "Log a Workout"],
        ["/workouts", "History"],
        ["/habits", "Habits"],
        ["/profile", "Profile"],
      ]
    : [
        ["/", "Home"],
        ["/login", "Login"],
        ["/register", "Sign Up"],
      ];
  const nav = links
    .map(([href, label]) => `<li><a href="${href}"${req.path === href ? ' class="active"' : ""}>${label}</a></li>`)
    .join("");

  const userBox = user
    ? `<span class="who">Signed in as <strong>${esc(user.username)}</strong></span> <a class="btn small" href="/logout">Logout</a>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} - Reps&amp;Habits</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <header class="site-header">
    <h1 class="logo">Reps<span>&amp;</span>Habits</h1>
    <div class="header-right">
      ${userBox}
      <button id="theme-toggle" type="button">Dark mode</button>
    </div>
  </header>
  <div class="page-layout">
    <nav class="side-nav"><ul>${nav}</ul></nav>
    <main class="content">
      ${flashHtml}
      ${body}
    </main>
  </div>
  <script src="/app.js"></script>
</body>
</html>`;
}

// Format a DB number (e.g. "135.00") nicely (135).
const num = (n) => Number(n);

// Validate + clean the workout form. Returns {error} or {values}.
function parseWorkout(body) {
  const exercise = String(body.exercise || "").trim();
  const weight = Number(body.weight);
  const reps = Number(body.reps);
  const sets = Number(body.sets);
  const date = String(body.workout_date || "");
  const notes = String(body.notes || "").trim().slice(0, 255);

  if (!exercise || exercise.length > 100) return { error: "Please enter an exercise name (max 100 characters)." };
  if (!Number.isFinite(weight) || weight < 0 || weight > 9999) return { error: "Weight must be a number from 0 to 9999." };
  if (!Number.isInteger(reps) || reps < 1 || reps > 1000) return { error: "Reps must be a whole number of at least 1." };
  if (!Number.isInteger(sets) || sets < 1 || sets > 100) return { error: "Sets must be a whole number of at least 1." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Please pick a valid date." };
  return { values: { exercise, weight, reps, sets, date, notes } };
}

// Progressive overload rule: if the last session hit 8+ reps,
// add 5 to the weight; otherwise stay put and chase 8+ reps first.
function suggestNext(w) {
  const weight = num(w.weight);
  if (w.reps >= 8) {
    return { weight: weight + 5, text: `Hit ${w.reps} reps last time, so try ${weight + 5} next.` };
  }
  return { weight: weight, text: `Last time was ${w.reps} reps at ${weight}. Stay at ${weight} until you hit 8+ reps.` };
}

// HTML for the workout form (used for both "new" and "edit").
function workoutForm(action, w, buttonLabel, exercises) {
  w = w || {};
  const today = new Date().toISOString().slice(0, 10);
  const options = (exercises || []).map((e) => `<option value="${esc(e)}">`).join("");
  return `<form method="POST" action="${action}" class="card form-grid">
    <label>Exercise
      <input type="text" name="exercise" id="exercise" list="exercise-list" maxlength="100" required value="${esc(w.exercise)}">
      <datalist id="exercise-list">${options}</datalist>
    </label>
    <p id="suggest-hint" class="hint"></p>
    <label>Weight (lbs)
      <input type="number" name="weight" min="0" max="9999" step="0.5" required value="${esc(w.weight !== undefined ? num(w.weight) : "")}">
    </label>
    <label>Reps
      <input type="number" name="reps" min="1" max="1000" step="1" required value="${esc(w.reps)}">
    </label>
    <label>Sets
      <input type="number" name="sets" min="1" max="100" step="1" required value="${esc(w.sets)}">
    </label>
    <label>Date
      <input type="date" name="workout_date" required value="${esc(w.workout_date || today)}">
    </label>
    <label>Notes (optional)
      <input type="text" name="notes" maxlength="255" value="${esc(w.notes)}">
    </label>
    <button type="submit" class="btn">${buttonLabel}</button>
  </form>`;
}

// HTML for the habit form (used for both "new" and "edit").
function habitForm(action, h, buttonLabel) {
  h = h || {};
  return `<form method="POST" action="${action}" class="card form-inline">
    <label>Habit
      <input type="text" name="name" maxlength="100" required placeholder="e.g. Drink 1 gallon of water" value="${esc(h.name)}">
    </label>
    <label>Goal (times per week)
      <input type="number" name="goal_per_week" min="1" max="14" step="1" required value="${esc(h.goal_per_week || 3)}">
    </label>
    <button type="submit" class="btn">${buttonLabel}</button>
  </form>`;
}

// Parse the habit form. Returns {error} or {values}.
function parseHabit(body) {
  const name = String(body.name || "").trim();
  const goal = Number(body.goal_per_week);
  if (!name || name.length > 100) return { error: "Please enter a habit name (max 100 characters)." };
  if (!Number.isInteger(goal) || goal < 1 || goal > 14) return { error: "Goal must be a whole number from 1 to 14." };
  return { values: { name, goal } };
}

const notFound = (req, res) =>
  res.status(404).send(layout(req, "Not found", `<h2>Not found</h2><p>That item doesn't exist (or isn't yours). <a href="/dashboard">Back to dashboard</a></p>`));

// =========================================================
// PUBLIC PAGES: home, register, login, logout
// =========================================================

// ---- Home (page 1) ----
app.get("/", (req, res) => {
  const user = req.session.user;
  const cta = user
    ? `<p>Welcome back, <strong>${esc(user.username)}</strong>. <a class="btn" href="/workouts/new">Log a workout</a> <a class="btn secondary" href="/dashboard">Open dashboard</a></p>`
    : `<p><a class="btn" href="/register">Create an account</a> <a class="btn secondary" href="/login">Log in</a></p>`;
  res.send(
    layout(
      req,
      "Home",
      `<span class="badge">&#9679; BUILT FOR ME</span>
      <h2>Reps, Habits, and Real Progress</h2>
      <p>Reps&amp;Habits is a workout and habit tracker that does the thinking for you. Log your lifts, check off your habits, and let the app tell you when it's time to add weight.</p>
      ${cta}
      <div class="feature-grid">
        <div class="feature-card"><h3>Log workouts</h3><p>Record the exercise, weight, reps, and sets, then edit or delete entries any time.</p></div>
        <div class="feature-card"><h3>Auto progressive overload</h3><p>No more tracking weights in your head. The dashboard suggests your next weight for every lift.</p></div>
        <div class="feature-card"><h3>Habit tracker</h3><p>Set weekly goals and check habits off to keep your streak honest.</p></div>
        <div class="feature-card"><h3>Private by default</h3><p>Logging, history, habits and the dashboard are only visible once you're logged in.</p></div>
      </div>`
    )
  );
});

// ---- Register (page 2) ----
app.get("/register", (req, res) => {
  if (req.session.user) return res.redirect("/dashboard");
  res.send(layout(req, "Sign Up", registerForm()));
});

function registerForm(error, values) {
  values = values || {};
  return `<h2>Create Account</h2>
  ${error ? `<div class="flash error">${esc(error)}</div>` : ""}
  <form method="POST" action="/register" class="card form-grid narrow">
    <label>Username <input type="text" name="username" maxlength="30" required value="${esc(values.username)}"></label>
    <label>Email <input type="email" name="email" maxlength="100" required value="${esc(values.email)}"></label>
    <label>Password (6+ characters) <input type="password" name="password" minlength="6" required></label>
    <button type="submit" class="btn">Sign Up</button>
  </form>
  <p>Already have an account? <a href="/login">Login here</a></p>`;
}

app.post(
  "/register",
  ah(async (req, res) => {
    const username = String(req.body.username || "").trim();
    const email = String(req.body.email || "").trim();
    const password = String(req.body.password || "");

    // Basic validation before touching the database.
    let error = null;
    if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) error = "Username must be 3-30 letters, numbers, or underscores.";
    else if (!/^\S+@\S+\.\S+$/.test(email)) error = "Please enter a valid email address.";
    else if (password.length < 6) error = "Password must be at least 6 characters.";
    if (error) return res.send(layout(req, "Sign Up", registerForm(error, { username, email })));

    // Hash the password, then insert. A duplicate username/email
    // violates the UNIQUE constraints and lands in the catch block.
    const hash = await bcrypt.hash(password, SALT_ROUNDS);
    try {
      await db.query("INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)", [username, email, hash]);
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") {
        return res.send(layout(req, "Sign Up", registerForm("That username or email is already taken.", { username, email })));
      }
      throw err;
    }
    flash(req, "success", "You have successfully registered. Please log in.");
    res.redirect("/login");
  })
);

// ---- Login (page 3) ----
function loginForm(error) {
  return `<h2>Login</h2>
  ${error ? `<div class="flash error">${esc(error)}</div>` : ""}
  <form method="POST" action="/login" class="card form-grid narrow">
    <label>Username <input type="text" name="username" required></label>
    <label>Password <input type="password" name="password" required></label>
    <button type="submit" class="btn">Log In</button>
  </form>
  <p>Need an account? <a href="/register">Register here</a></p>`;
}

app.get("/login", (req, res) => {
  if (req.session.user) return res.redirect("/dashboard");
  const loggedOut = req.query.loggedout ? `<div class="flash success">You have been logged out successfully.</div>` : "";
  res.send(layout(req, "Login", loggedOut + loginForm()));
});

app.post(
  "/login",
  ah(async (req, res, next) => {
    const username = String(req.body.username || "");
    const password = String(req.body.password || "");
    const [rows] = await db.query("SELECT id, username, password_hash FROM users WHERE username = ?", [username]);

    // Same message whether the username or the password was wrong.
    const bad = () => res.send(layout(req, "Login", loginForm("The login credentials were incorrect.")));
    if (rows.length === 0) return bad();
    const ok = await bcrypt.compare(password, rows[0].password_hash);
    if (!ok) return bad();

    // Start a fresh session (prevents session fixation) and remember who logged in.
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = { id: rows[0].id, username: rows[0].username };
      req.session.flash = { type: "success", msg: "You have logged in successfully." };
      req.session.save(() => res.redirect("/dashboard"));
    });
  })
);

// ---- Logout: destroy the session ----
app.get("/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.redirect("/login?loggedout=1");
  });
});

// =========================================================
// PROTECTED PAGES (login required)
// =========================================================

// ---- Dashboard (page 4) ----
app.get(
  "/dashboard",
  requireLogin,
  ah(async (req, res) => {
    const uid = req.session.user.id;
    const [[totals]] = await db.query(
      "SELECT COUNT(*) AS workouts, COALESCE(SUM(weight*reps*sets),0) AS volume FROM workouts WHERE user_id = ?",
      [uid]
    );
    const [[week]] = await db.query(
      "SELECT COUNT(*) AS n FROM workouts WHERE user_id = ? AND workout_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)",
      [uid]
    );
    const [[habitCount]] = await db.query("SELECT COUNT(*) AS n FROM habits WHERE user_id = ?", [uid]);

    // Latest entry per exercise -> progressive overload suggestion.
    const [latest] = await db.query(
      `SELECT w.* FROM workouts w
       JOIN (SELECT exercise, MAX(id) AS mid FROM workouts WHERE user_id = ? GROUP BY exercise) m ON w.id = m.mid
       ORDER BY w.exercise`,
      [uid]
    );
    const [recent] = await db.query(
      "SELECT * FROM workouts WHERE user_id = ? ORDER BY workout_date DESC, id DESC LIMIT 5",
      [uid]
    );

    const overload = latest.length
      ? `<table><thead><tr><th>Exercise</th><th>Last</th><th>Next time</th></tr></thead><tbody>${latest
          .map((w) => {
            const s = suggestNext(w);
            return `<tr><td>${esc(w.exercise)}</td><td>${num(w.weight)} lbs x ${w.reps}</td><td><strong>${s.weight} lbs</strong><br><span class="hint">${esc(s.text)}</span></td></tr>`;
          })
          .join("")}</tbody></table>`
      : `<p class="hint">Log a workout and your next-weight suggestions will show up here.</p>`;

    const recentHtml = recent.length
      ? `<table><thead><tr><th>Date</th><th>Exercise</th><th>Weight</th><th>Reps x Sets</th></tr></thead><tbody>${recent
          .map((w) => `<tr><td>${esc(w.workout_date)}</td><td>${esc(w.exercise)}</td><td>${num(w.weight)}</td><td>${w.reps} x ${w.sets}</td></tr>`)
          .join("")}</tbody></table>`
      : `<p class="hint">No workouts yet. <a href="/workouts/new">Log your first one.</a></p>`;

    res.send(
      layout(
        req,
        "Dashboard",
        `<h2>Dashboard</h2>
        <p>Welcome, <strong>${esc(req.session.user.username)}</strong>.</p>
        <div class="stats">
          <div class="stat"><span class="stat-num">${totals.workouts}</span><span>Workouts logged</span></div>
          <div class="stat"><span class="stat-num">${week.n}</span><span>Last 7 days</span></div>
          <div class="stat"><span class="stat-num">${Math.round(num(totals.volume)).toLocaleString("en-US")}</span><span>Total volume (lbs)</span></div>
          <div class="stat"><span class="stat-num">${habitCount.n}</span><span>Habits tracked</span></div>
        </div>
        <h3>Progressive overload: your next weights</h3>
        ${overload}
        <h3>Recent workouts</h3>
        ${recentHtml}`
      )
    );
  })
);

// ---- Small JSON endpoint used by the "Log a Workout" form's JavaScript ----
app.get(
  "/api/suggest",
  requireLogin,
  ah(async (req, res) => {
    const exercise = String(req.query.exercise || "").trim();
    const [rows] = await db.query(
      "SELECT * FROM workouts WHERE user_id = ? AND exercise = ? ORDER BY workout_date DESC, id DESC LIMIT 1",
      [req.session.user.id, exercise]
    );
    if (rows.length === 0) return res.json({ message: "" });
    res.json({ message: "Suggestion: " + suggestNext(rows[0]).text });
  })
);

// ---- WORKOUTS: Create (page 5: Log a Workout) ----
app.get(
  "/workouts/new",
  requireLogin,
  ah(async (req, res) => {
    const [ex] = await db.query("SELECT DISTINCT exercise FROM workouts WHERE user_id = ? ORDER BY exercise", [req.session.user.id]);
    res.send(
      layout(req, "Log a Workout", `<h2>Log a Workout</h2>${workoutForm("/workouts", null, "Save workout", ex.map((e) => e.exercise))}`)
    );
  })
);

app.post(
  "/workouts",
  requireLogin,
  ah(async (req, res) => {
    const p = parseWorkout(req.body);
    if (p.error) {
      flash(req, "error", p.error);
      return res.redirect("/workouts/new");
    }
    const v = p.values;
    await db.query(
      "INSERT INTO workouts (user_id, exercise, weight, reps, sets, workout_date, notes) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [req.session.user.id, v.exercise, v.weight, v.reps, v.sets, v.date, v.notes]
    );
    flash(req, "success", "Workout saved.");
    res.redirect("/workouts");
  })
);

// ---- WORKOUTS: Read (page 6: History) ----
app.get(
  "/workouts",
  requireLogin,
  ah(async (req, res) => {
    const [rows] = await db.query(
      "SELECT * FROM workouts WHERE user_id = ? ORDER BY workout_date DESC, id DESC",
      [req.session.user.id]
    );
    const table = rows.length
      ? `<table><thead><tr><th>Date</th><th>Exercise</th><th>Weight</th><th>Reps</th><th>Sets</th><th>Notes</th><th></th></tr></thead><tbody>${rows
          .map(
            (w) => `<tr>
            <td>${esc(w.workout_date)}</td><td>${esc(w.exercise)}</td><td>${num(w.weight)}</td><td>${w.reps}</td><td>${w.sets}</td><td>${esc(w.notes)}</td>
            <td class="actions">
              <a class="btn small secondary" href="/workouts/${w.id}/edit">Edit</a>
              <form method="POST" action="/workouts/${w.id}/delete" data-confirm="Delete this workout?"><button class="btn small danger" type="submit">Delete</button></form>
            </td></tr>`
          )
          .join("")}</tbody></table>`
      : `<p class="hint">Nothing here yet.</p>`;
    res.send(layout(req, "History", `<h2>Workout History</h2><p><a class="btn" href="/workouts/new">+ Log a workout</a></p>${table}`));
  })
);

// ---- WORKOUTS: Update ----
app.get(
  "/workouts/:id/edit",
  requireLogin,
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const [rows] = await db.query("SELECT * FROM workouts WHERE id = ? AND user_id = ?", [id, req.session.user.id]);
    if (rows.length === 0) return notFound(req, res);
    res.send(layout(req, "Edit workout", `<h2>Edit Workout</h2>${workoutForm(`/workouts/${id}/update`, rows[0], "Save changes")}<p><a href="/workouts">Cancel</a></p>`));
  })
);

app.post(
  "/workouts/:id/update",
  requireLogin,
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const p = parseWorkout(req.body);
    if (p.error) {
      flash(req, "error", p.error);
      return res.redirect(`/workouts/${id}/edit`);
    }
    const v = p.values;
    // "AND user_id = ?" makes sure users can only change their own rows.
    const [result] = await db.query(
      "UPDATE workouts SET exercise=?, weight=?, reps=?, sets=?, workout_date=?, notes=? WHERE id=? AND user_id=?",
      [v.exercise, v.weight, v.reps, v.sets, v.date, v.notes, id, req.session.user.id]
    );
    if (result.affectedRows === 0) return notFound(req, res);
    flash(req, "success", "Workout updated.");
    res.redirect("/workouts");
  })
);

// ---- WORKOUTS: Delete ----
app.post(
  "/workouts/:id/delete",
  requireLogin,
  ah(async (req, res) => {
    await db.query("DELETE FROM workouts WHERE id = ? AND user_id = ?", [Number(req.params.id), req.session.user.id]);
    flash(req, "success", "Workout deleted.");
    res.redirect("/workouts");
  })
);

// ---- HABITS: Create + Read (page 7) ----
app.get(
  "/habits",
  requireLogin,
  ah(async (req, res) => {
    const [rows] = await db.query("SELECT * FROM habits WHERE user_id = ? ORDER BY id DESC", [req.session.user.id]);
    const list = rows.length
      ? `<table><thead><tr><th>Habit</th><th>Goal / week</th><th>Check-ins</th><th></th></tr></thead><tbody>${rows
          .map(
            (h) => `<tr>
            <td>${esc(h.name)}</td><td>${h.goal_per_week}</td><td>${h.check_ins}</td>
            <td class="actions">
              <form method="POST" action="/habits/${h.id}/checkin"><button class="btn small" type="submit">Check in</button></form>
              <a class="btn small secondary" href="/habits/${h.id}/edit">Edit</a>
              <form method="POST" action="/habits/${h.id}/delete" data-confirm="Delete this habit?"><button class="btn small danger" type="submit">Delete</button></form>
            </td></tr>`
          )
          .join("")}</tbody></table>`
      : `<p class="hint">No habits yet. Add one above.</p>`;
    res.send(layout(req, "Habits", `<h2>Habit Tracker</h2><h3>Add a habit</h3>${habitForm("/habits", null, "Add habit")}<h3>Your habits</h3>${list}`));
  })
);

app.post(
  "/habits",
  requireLogin,
  ah(async (req, res) => {
    const p = parseHabit(req.body);
    if (p.error) {
      flash(req, "error", p.error);
      return res.redirect("/habits");
    }
    await db.query("INSERT INTO habits (user_id, name, goal_per_week) VALUES (?, ?, ?)", [req.session.user.id, p.values.name, p.values.goal]);
    flash(req, "success", "Habit added.");
    res.redirect("/habits");
  })
);

// ---- HABITS: Update ----
app.get(
  "/habits/:id/edit",
  requireLogin,
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const [rows] = await db.query("SELECT * FROM habits WHERE id = ? AND user_id = ?", [id, req.session.user.id]);
    if (rows.length === 0) return notFound(req, res);
    res.send(layout(req, "Edit habit", `<h2>Edit Habit</h2>${habitForm(`/habits/${id}/update`, rows[0], "Save changes")}<p><a href="/habits">Cancel</a></p>`));
  })
);

app.post(
  "/habits/:id/update",
  requireLogin,
  ah(async (req, res) => {
    const id = Number(req.params.id);
    const p = parseHabit(req.body);
    if (p.error) {
      flash(req, "error", p.error);
      return res.redirect(`/habits/${id}/edit`);
    }
    const [result] = await db.query("UPDATE habits SET name=?, goal_per_week=? WHERE id=? AND user_id=?", [
      p.values.name,
      p.values.goal,
      id,
      req.session.user.id,
    ]);
    if (result.affectedRows === 0) return notFound(req, res);
    flash(req, "success", "Habit updated.");
    res.redirect("/habits");
  })
);

// ---- HABITS: check in (+1) and Delete ----
app.post(
  "/habits/:id/checkin",
  requireLogin,
  ah(async (req, res) => {
    await db.query("UPDATE habits SET check_ins = check_ins + 1 WHERE id = ? AND user_id = ?", [Number(req.params.id), req.session.user.id]);
    flash(req, "success", "Checked in. Nice work.");
    res.redirect("/habits");
  })
);

app.post(
  "/habits/:id/delete",
  requireLogin,
  ah(async (req, res) => {
    await db.query("DELETE FROM habits WHERE id = ? AND user_id = ?", [Number(req.params.id), req.session.user.id]);
    flash(req, "success", "Habit deleted.");
    res.redirect("/habits");
  })
);

// ---- Profile (page 8) ----
app.get(
  "/profile",
  requireLogin,
  ah(async (req, res) => {
    const uid = req.session.user.id;
    const [[u]] = await db.query("SELECT username, email, created_at FROM users WHERE id = ?", [uid]);
    const [[w]] = await db.query("SELECT COUNT(*) AS n FROM workouts WHERE user_id = ?", [uid]);
    const [[h]] = await db.query("SELECT COUNT(*) AS n FROM habits WHERE user_id = ?", [uid]);
    res.send(
      layout(
        req,
        "Profile",
        `<h2>Your Profile</h2>
        <div class="card">
          <p><strong>Username:</strong> ${esc(u.username)}</p>
          <p><strong>Email:</strong> ${esc(u.email)}</p>
          <p><strong>Member since:</strong> ${esc(String(u.created_at).slice(0, 10))}</p>
          <p><strong>Workouts logged:</strong> ${w.n}</p>
          <p><strong>Habits tracked:</strong> ${h.n}</p>
          <p><a class="btn" href="/logout">Logout</a></p>
        </div>`
      )
    );
  })
);

// =========================================================
// ERROR HANDLING + START
// =========================================================
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send(layout(req, "Error", `<h2>Something went wrong</h2><p>Please try again.</p>`));
});

initTables()
  .then(() => {
    console.log("Database connection established");
    app.listen(PORT, () => console.log("Server listening on port " + PORT));
  })
  .catch((err) => {
    console.error("Couldn't connect to MySQL:", err.message);
    process.exit(1);
  });

-- =========================================================
-- schema.sql
-- Documents the database used by Reps&Habits.
-- NOTE: server.js runs these same CREATE TABLE IF NOT EXISTS
-- statements automatically at startup, so you normally do
-- not need to run this file by hand.
-- =========================================================

CREATE DATABASE IF NOT EXISTS workout_tracker;
USE workout_tracker;

-- One row per account. password_hash is a bcrypt hash.
CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    email VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Workout log entries (CRUD). Each row belongs to one user.
CREATE TABLE IF NOT EXISTS workouts (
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
);

-- Habits to track (CRUD). check_ins counts how many times
-- the user has checked the habit off.
CREATE TABLE IF NOT EXISTS habits (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    goal_per_week INT NOT NULL DEFAULT 3,
    check_ins INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

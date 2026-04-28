# Isyiga Distribution Management System

Web application for managing one-time Isyiga distribution to citizens.

## Features

- Role-based access: Admin and Agent
- Citizen registration with unique National ID
- Duplicate distribution prevention
- Distribution confirmation with timestamp and employee tracking
- Admin dashboard with summary metrics
- Report filtering by location, date, and employee
- Export to CSV and Excel

## Tech Stack

- Node.js + Express
- SQLite (better-sqlite3)
- EJS templates
- Vanilla JavaScript frontend

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Start the server:

   ```bash
   npm start
   ```

3. Open:

   [http://localhost:3000](http://localhost:3000)

## Default Accounts

- Admin: `admin` / `admin123`
- Agent: `agent` / `agent123`

## Core Rules Enforced

- `national_id` is unique for every citizen.
- Citizen cannot be marked as received more than once.
- Every distribution action stores date/time and responsible employee.

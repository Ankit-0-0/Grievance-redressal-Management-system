# Grievance Redressal Management System

A web-based Grievance Redressal Management System for students, administrators, and officers. Students can submit grievances and track their progress, while admins can assign officers, update statuses, add remarks, and monitor the full resolution workflow.

## Features

### Student
- Login with registration number and password
- Submit grievances with category, priority, description, additional information, and file attachment
- Track grievance status from the dashboard
- View detailed grievance history and admin/officer remarks
- Re-upload files when more information is requested
- Confirm resolution after a grievance is marked resolved

### Admin
- View and manage all submitted grievances
- Filter and review grievances by status and priority
- Assign grievances to officers or departments
- Update status: In Progress, Resolved, Rejected, or Needs More Info
- Add remarks and maintain a visible history timeline
- Export grievance data for reporting

### Officer
- View assigned grievances
- Add progress remarks and resolution updates
- Participate in the grievance workflow through role-based access

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML5, CSS3, Vanilla JavaScript |
| Backend | Node.js, Express.js |
| Database | MySQL using `mysql2` |
| File Uploads | Multer |
| Reports | JSON to CSV / PPTX generation utilities |

## Project Structure

```text
grievance-project/
├── frontend/
│   ├── admin.html
│   ├── dashboard.html
│   ├── grievance-details.html
│   ├── login.html
│   ├── officer.html
│   ├── css/
│   │   └── style.css
│   └── js/
│       └── app.js
├── uploads/
│   └── .gitkeep
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
└── server.js
```

## Getting Started

### 1. Clone the repository

```bash
git clone <your-repository-url>
cd grievance-project
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env` file from the example:

```bash
cp .env.example .env
```

Update the values according to your local MySQL setup:

```env
PORT=3000
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=your_mysql_password
DB_NAME=grievance_system
```

### 4. Set up MySQL

Create the database before starting the server:

```sql
CREATE DATABASE grievance_system;
```

The server verifies and creates the required tables/columns during startup.

### 5. Run the application

```bash
npm start
```

The backend runs at:

```text
http://localhost:3000
```

The frontend is served from the same Express server, so open:

```text
http://localhost:3000/login.html
```

## Default Seed Users

The project seeds sample users for local testing.

| Role | Username / Registration No. | Password |
| --- | --- | --- |
| Student | `student01` | `student123` |
| Student | `student02` | `student123` |
| Admin | `admin1` | `admin123` |
| Admin | `admin2` | `admin123` |
| Officer | `acad01`, `hostel01`, `exam01`, etc. | `officer123` |

These credentials are for development/demo use only.

## Notes

- This is an academic/project implementation and is not production-ready as-is.
- Passwords are currently stored in plain text for demo simplicity; production use should add password hashing such as bcrypt.
- Authentication uses in-memory sessions and browser storage; production use should use stronger session/JWT handling.
- Uploaded files are stored in the local `uploads/` folder and are intentionally ignored by Git.
- Add screenshots to the README after pushing the first clean version to GitHub.

## Author

Ankit Kumar Das

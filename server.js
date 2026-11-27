const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(cors());

// Serve frontend and backend from the same location
app.use(express.static(__dirname));

// 1. Connect to the database
const db = new sqlite3.Database('./university.db', (err) => {
    if (err) {
        console.error('Database connection error:', err.message);
    } else {
        console.log('Connected to SQLite database successfully!');
    }
});

// 2. Create tables in the database
db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS staff (
        employeeId TEXT PRIMARY KEY,
        staffName TEXT,
        department TEXT,
        descriptor TEXT,
        registeredAt TEXT
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS attendance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employeeId TEXT,
        name TEXT,
        department TEXT,
        date TEXT,
        entryTime TEXT,
        exitTime TEXT,
        timeInside TEXT,
        status TEXT
    )`);
});

// 3. API: Register staff
app.post('/api/register', (req, res) => {
    const { employeeId, staffName, department, descriptor, registeredAt } = req.body;
    const query = `INSERT INTO staff (employeeId, staffName, department, descriptor, registeredAt) VALUES (?, ?, ?, ?, ?)`;
    
    db.run(query, [employeeId, staffName, department, JSON.stringify(descriptor), registeredAt], function(err) {
        if (err) {
            return res.json({ success: false, message: "Employee ID already exists in Database!" });
        }
        res.json({ success: true, message: "Staff registered successfully!" });
    });
});

// 4. API: Fetch list of all registered staff
app.get('/api/staff', (req, res) => {
    db.all(`SELECT * FROM staff`, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        const staffList = rows.map(s => ({
            ...s,
            descriptor: JSON.parse(s.descriptor)
        }));
        res.json(staffList);
    });
});

// 4.1 API: Delete registered staff by Employee ID
app.delete('/api/staff/:employeeId', (req, res) => {
    const employeeId = req.params.employeeId;
    db.run(`DELETE FROM staff WHERE employeeId = ?`, [employeeId], function(err) {
        if (err) {
            return res.status(500).json({ success: false, message: err.message });
        }
        if (this.changes === 0) {
            return res.json({ success: false, message: "Staff not found in database!" });
        }
        res.json({ success: true, message: "Staff deleted successfully!" });
    });
});

// 5. API: Save attendance (Entry / Exit) with strict duplicate entry restriction per user
app.post('/api/attendance', (req, res) => {
    const { employeeId, name, department, date, entryTime, exitTime, timeInside, status, type } = req.body;

    if (type === 'entry') {
        // Check karein ki kya yeh specific employee pehle se Inside hai ya nahi
        db.get(`SELECT id FROM attendance WHERE employeeId = ? AND status = 'Inside'`, [employeeId], (err, row) => {
            if (err) return res.status(500).json({ error: err.message });
            
            if (row) {
                return res.json({ success: false, message: "Staff is already inside! Please exit first." });
            }

            // Department ko bhi properly insert kar rahe hain taaki har staff ki entry alag track ho
            const query = `INSERT INTO attendance (employeeId, name, department, date, entryTime, exitTime, timeInside, status) VALUES (?, ?, ?, ?, ?, '---', 'Active', 'Inside')`;
            db.run(query, [employeeId, name, department || '---', date, entryTime], function(err) {
                if (err) return res.status(500).json({ error: err.message });
                res.json({ success: true, message: "Entry recorded" });
            });
        });
    } else if (type === 'exit') {
        db.get(`SELECT id, entryTime FROM attendance WHERE employeeId = ? AND date = ? AND status = 'Inside' ORDER BY id DESC LIMIT 1`, [employeeId, date], (err, row) => {
            let calculatedTimeInside = "0 hrs 1 mins";
            
            if (row && row.entryTime) {
                try {
                    const entryDateTime = new Date(`${date} ${row.entryTime}`);
                    const exitDateTime = new Date(`${date} ${exitTime}`);
                    const diffMs = exitDateTime - entryDateTime;
                    
                    if (diffMs > 0) {
                        const totalSecs = Math.floor(diffMs / 1000);
                        const diffHrs = Math.floor(totalSecs / 3600);
                        const diffMins = Math.floor((totalSecs % 3600) / 60);
                        
                        if (diffHrs === 0 && diffMins === 0) {
                            calculatedTimeInside = "0 hrs 1 mins";
                        } else {
                            calculatedTimeInside = `${diffHrs} hrs ${diffMins} mins`;
                        }
                    }
                } catch (e) {
                    calculatedTimeInside = "0 hrs 1 mins";
                }
            }

            const query = `UPDATE attendance SET exitTime = ?, timeInside = ?, status = 'Exited' WHERE employeeId = ? AND date = ? AND status = 'Inside'`;
            db.run(query, [exitTime, calculatedTimeInside, employeeId, date], function(err) {
                if (err) return res.status(500).json({ error: err.message });
                res.json({ success: true, message: "Exit recorded" });
            });
        });
    }
});

// 6. API: View attendance records
app.get('/api/attendance', (req, res) => {
    db.all(`SELECT * FROM attendance ORDER BY id DESC`, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows);
    });
});

// 7. API: Search complete attendance records by Employee ID or Name
app.get('/api/attendance/search', (req, res) => {
    const searchQuery = req.query.q || '';
    const query = `SELECT * FROM attendance WHERE employeeId LIKE ? OR name LIKE ? ORDER BY id DESC`;
    const searchTerm = `%${searchQuery}%`;

    db.all(query, [searchTerm, searchTerm], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows);
    });
});

// 8. API: View total trip count (Entry Count) by date or overall
app.get('/api/stats/daily-count', (req, res) => {
    const selectedDate = req.query.date;

    if (selectedDate) {
        const query = `SELECT employeeId, name, department, COUNT(*) as totalTrips FROM attendance WHERE date = ? GROUP BY employeeId ORDER BY totalTrips DESC`;
        db.all(query, [selectedDate], (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json(rows);
        });
    } else {
        const query = `SELECT employeeId, name, department, COUNT(*) as totalTrips FROM attendance GROUP BY employeeId ORDER BY totalTrips DESC`;
        db.all(query, [], (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json(rows);
        });
    }
});

// Server is running
app.listen(3000, () => {
    console.log('Backend Server is running on http://localhost:3000');
});
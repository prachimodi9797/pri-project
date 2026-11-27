const MODEL_URL = "https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@master/weights";
let modelsLoaded = false;
let currentStream = null;
let gateInterval = null;
let activeProcessingId = null; // Sirf active staff ko lock karne ke liye, dusre staff ke liye nahi

// ========================================
// 1. LOAD FACE-API MODELS
// ========================================
async function loadModels() {
    if (modelsLoaded) return;
    try {
        console.log("Loading face-api models...");
        await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
        await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
        await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL);
        modelsLoaded = true;
        console.log("Models loaded successfully!");
    } catch (error) {
        console.error("Error loading models:", error);
    }
}

// ========================================
// 2. STOP ALL ACTIVE CAMERAS SAFELY
// ========================================
function stopAllActiveStreams() {
    if (gateInterval) {
        clearInterval(gateInterval);
        gateInterval = null;
    }
    activeProcessingId = null;

    if (currentStream) {
        currentStream.getTracks().forEach(track => {
            track.stop();
        });
        currentStream = null;
    }

    const videos = document.querySelectorAll("video");
    videos.forEach(video => {
        if (video.srcObject) {
            video.srcObject.getTracks().forEach(track => track.stop());
            video.srcObject = null;
        }
    });
}

// ========================================
// 3. PAGE NAVIGATION
// ========================================
function showPage(pageId) {
    stopAllActiveStreams();

    const pages = document.querySelectorAll(".page");
    pages.forEach(page => page.classList.remove("active-page"));

    const selectedPage = document.getElementById(pageId);
    if (selectedPage) {
        selectedPage.classList.add("active-page");
    }

    const buttons = document.querySelectorAll(".nav-btn");
    buttons.forEach(button => button.classList.remove("active"));

    buttons.forEach(button => {
        if (button.getAttribute("onclick") === `showPage('${pageId}')`) {
            button.classList.add("active");
        }
    });

    if (pageId === "register") {
        setTimeout(startRegisterCamera, 200);
        loadRegisteredStaffTable();
    } else if (pageId === "entry") {
        setTimeout(() => startGateCamera("entry"), 200);
    } else if (pageId === "exit") {
        setTimeout(() => startGateCamera("exit"), 200);
    }

    if (pageId === "attendance") {
        loadAttendanceTable();
        loadDailyTripCount();
    }
    updateDashboardStats();
}

// ========================================
// 4. DATE AND TIME
// ========================================
function updateDateTime() {
    const now = new Date();
    const date = now.toLocaleDateString("en-IN", {
        weekday: "long", year: "numeric", month: "long", day: "numeric"
    });
    const time = now.toLocaleTimeString("en-IN", {
        hour: "2-digit", minute: "2-digit", second: "2-digit"
    });

    const dateEl = document.getElementById("currentDate");
    const timeEl = document.getElementById("currentTime");
    if (dateEl) dateEl.textContent = date;
    if (timeEl) timeEl.textContent = time;
}
setInterval(updateDateTime, 1000);
document.addEventListener("DOMContentLoaded", async () => {
    updateDateTime();
    await loadModels();
    updateDashboardStats();
    loadRegisteredStaffTable();
});

// ========================================
// 5. REGISTER CAMERA & DATABASE LOGIC
// ========================================
async function startRegisterCamera() {
    const video = document.getElementById("registerCamera");
    const statusEl = document.getElementById("registerCameraStatus");
    if (!video) return;

    await loadModels();

    try {
        currentStream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
        video.srcObject = currentStream;
        await video.play();
        if (statusEl) statusEl.textContent = "Camera active. Ready to register.";
    } catch (error) {
        console.error("Register camera error:", error);
        if (statusEl) statusEl.textContent = "Camera busy or permission denied.";
    }
}

async function registerStaff(event) {
    event.preventDefault();
    await loadModels();

    const employeeId = document.getElementById("employeeId").value.trim();
    const staffName = document.getElementById("staffName").value.trim();
    const department = document.getElementById("department").value.trim();
    const video = document.getElementById("registerCamera");
    const statusEl = document.getElementById("registerCameraStatus");

    if (!video || !video.srcObject) {
        alert("Camera not active.");
        return;
    }

    if (statusEl) statusEl.textContent = "Detecting face for registration...";

    try {
        const detection = await faceapi.detectSingleFace(
            video, 
            new faceapi.TinyFaceDetectorOptions()
        ).withFaceLandmarks().withFaceDescriptor();

        if (!detection) {
            alert("Face not detected clearly! Please look at the camera properly.");
            if (statusEl) statusEl.textContent = "Face detection failed. Try again.";
            return;
        }

        const descriptorArray = Array.from(detection.descriptor);

        const staffData = {
            employeeId,
            staffName,
            department,
            descriptor: descriptorArray,
            registeredAt: new Date().toLocaleString()
        };

        const response = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(staffData)
        });

        const result = await response.json();

        if (result.success) {
            alert("Staff Registered Successfully in Database!\nName: " + staffName);
            document.querySelector("#register form").reset();
            if (statusEl) statusEl.textContent = "Registration Successful in Database!";
            updateDashboardStats();
            loadRegisteredStaffTable();
        } else {
            alert("Error: " + result.message);
            if (statusEl) statusEl.textContent = result.message;
        }

    } catch (err) {
        console.error(err);
        alert("Error connecting to server during registration.");
    }
}

// ========================================
// 5.1 DELETE REGISTERED STAFF FUNCTION
// ========================================
async function deleteStaff(employeeId) {
    if (!confirm(`Are you sure you want to delete staff ID: ${employeeId}?`)) {
        return;
    }

    try {
        const response = await fetch(`/api/staff/${encodeURIComponent(employeeId)}`, {
            method: 'DELETE'
        });
        const result = await response.json();

        if (result.success) {
            alert("Staff deleted successfully!");
            loadRegisteredStaffTable();
            updateDashboardStats();
        } else {
            alert("Failed to delete staff: " + (result.message || "Unknown error"));
        }
    } catch (err) {
        console.error("Error deleting staff:", err);
        alert("Server error during deletion.");
    }
}

// ========================================
// 5.2 LOAD REGISTERED STAFF TABLE IN UI
// ========================================
async function loadRegisteredStaffTable() {
    const tbody = document.querySelector("#registeredStaffTable tbody");
    if (!tbody) return;

    try {
        const res = await fetch('/api/staff');
        const staffList = await res.json();
        tbody.innerHTML = "";

        if (staffList.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: gray; padding: 10px;">No staff registered yet.</td></tr>`;
            return;
        }

        staffList.forEach(staff => {
            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td style="padding: 8px;">${staff.employeeId}</td>
                <td style="padding: 8px;">${staff.staffName}</td>
                <td style="padding: 8px;">${staff.department || '---'}</td>
                <td style="padding: 8px;">${staff.registeredAt || '---'}</td>
                <td style="padding: 8px;">
                    <button type="button" onclick="deleteStaff('${staff.employeeId}')" style="background-color: #dc3545; color: white; border: none; padding: 6px 12px; border-radius: 4px; cursor: pointer;">Delete</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    } catch (err) {
        console.error("Error loading registered staff:", err);
    }
}

// ========================================
// 6. AUTOMATIC GATE RECOGNITION (Strict Threshold 0.5)
// ========================================
const recentRecognitions = {}; 

async function startGateCamera(gateType) {
    await loadModels();
    const videoId = gateType === "entry" ? "entryCamera" : "exitCamera";
    const statusId = gateType === "entry" ? "entryCameraStatus" : "exitCameraStatus";
    const video = document.getElementById(videoId);
    const statusEl = document.getElementById(statusId);

    if (!video) return;

    try {
        currentStream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
        video.srcObject = currentStream;
        await video.play();
        if (statusEl) statusEl.textContent = "Camera running. Fetching staff from database...";

        const res = await fetch('/api/staff');
        const staffList = await res.json();

        if (staffList.length === 0) {
            if (statusEl) statusEl.textContent = "No staff registered in database yet!";
            return;
        }

        const labeledDescriptors = staffList.map(staff => {
            return new faceapi.LabeledFaceDescriptors(
                staff.employeeId,
                [new Float32Array(staff.descriptor)]
            );
        });

        const faceMatcher = new faceapi.FaceMatcher(labeledDescriptors, 0.5);

        if (gateInterval) clearInterval(gateInterval);

        gateInterval = setInterval(async () => {
            if (!video.srcObject || video.paused || video.ended) return;

            const detection = await faceapi.detectSingleFace(
                video, 
                new faceapi.TinyFaceDetectorOptions()
            ).withFaceLandmarks().withFaceDescriptor();

            if (detection) {
                const bestMatch = faceMatcher.findBestMatch(detection.descriptor);
                
                if (bestMatch.label !== "unknown") {
                    const matchedStaff = staffList.find(s => s.employeeId === bestMatch.label);
                    if (matchedStaff) {
                        
                        if (activeProcessingId === matchedStaff.employeeId) return;

                        const nowTime = Date.now();
                        const key = `${matchedStaff.employeeId}_${gateType}`;
                        if (recentRecognitions[key] && (nowTime - recentRecognitions[key] < 8000)) {
                            return; 
                        }
                        recentRecognitions[key] = nowTime;

                        activeProcessingId = matchedStaff.employeeId;

                        const canvasId = gateType === "entry" ? "entryCaptureCanvas" : "exitCaptureCanvas";
                        const msgId = gateType === "entry" ? "entryCaptureMessage" : "exitCaptureMessage";
                        const canvas = document.getElementById(canvasId);
                        if (canvas) {
                            const context = canvas.getContext("2d");
                            context.drawImage(video, 0, 0, canvas.width, canvas.height);
                        }
                        
                        const msgEl = document.getElementById(msgId);
                        if (msgEl) msgEl.textContent = "Recognized & Recorded: " + matchedStaff.staffName;

                        await sendAttendanceToServer(matchedStaff, gateType);
                    }
                } else {
                    if (statusEl) statusEl.textContent = "Face detected, but person not recognized.";
                }
            } else {
                if (statusEl) statusEl.textContent = "Scanning for faces...";
            }
        }, 1500);

    } catch (error) {
        console.error("Gate camera error:", error);
        if (statusEl) statusEl.textContent = "Camera permission error or server offline.";
    }
}

// ========================================
// 7. ATTENDANCE & STATS (Database Sync with Correct Name)
// ========================================
async function sendAttendanceToServer(staff, type) {
    const nowObj = new Date();
    const today = nowObj.toLocaleDateString();
    const timeNowStr = nowObj.toTimeString().split(' ')[0];

    const attendanceData = {
        employeeId: staff.employeeId,
        name: staff.staffName,
        department: staff.department || '---',
        date: today,
        entryTime: timeNowStr,
        exitTime: timeNowStr,
        timeInside: "Active",
        status: type === "entry" ? "Inside" : "Exited",
        type: type
    };

    try {
        const response = await fetch('/api/attendance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(attendanceData)
        });
        const result = await response.json();

        if (result.success) {
            const displayTime = nowObj.toLocaleTimeString();
            if (type === "entry") {
                document.getElementById("entryName").textContent = staff.staffName;
                document.getElementById("entryId").textContent = "Employee ID: " + staff.employeeId;
                document.getElementById("entryDate").textContent = today;
                document.getElementById("entryTime").textContent = displayTime;
                document.getElementById("entryCameraStatus").textContent = "✅ Entry Saved to DB: " + staff.staffName;
            } else {
                document.getElementById("exitName").textContent = staff.staffName;
                document.getElementById("exitId").textContent = "Employee ID: " + staff.employeeId;
                document.getElementById("exitDate").textContent = today;
                document.getElementById("exitTime").textContent = displayTime;
                document.getElementById("exitCameraStatus").textContent = "✅ Exit Saved to DB: " + staff.staffName;
            }
            updateDashboardStats();
        } else {
            if (type === "entry") {
                document.getElementById("entryCameraStatus").textContent = "⚠️ " + result.message;
            } else {
                document.getElementById("exitCameraStatus").textContent = "⚠️ " + result.message;
            }
        }
    } catch (err) {
        console.error("Error saving attendance to server:", err);
    } finally {
        setTimeout(() => {
            activeProcessingId = null;
        }, 3000);
    }
}

async function loadAttendanceTable() {
    const tbody = document.querySelector("#attendanceTable tbody");
    if (!tbody) return;

    try {
        const res = await fetch('/api/attendance');
        const attendance = await res.json();
        tbody.innerHTML = "";

        const today = new Date().toLocaleDateString();
        const todayAttendance = attendance.filter(row => row.date === today);

        if (todayAttendance.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: gray; padding: 10px;">No attendance records for today.</td></tr>`;
            return;
        }

        todayAttendance.forEach(row => {
            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td>${row.employeeId}</td>
                <td>${row.name || '---'}</td>
                <td>${row.entryTime || '---'}</td>
                <td>${row.exitTime || '---'}</td>
                <td>${row.timeInside || '---'}</td>
                <td><span class="badge ${row.status === 'Inside' ? 'in' : 'out'}">${row.status}</span></td>
            `;
            tbody.appendChild(tr);
        });
    } catch (err) {
        console.error("Error loading attendance table:", err);
    }
}

// ========================================
// 9. TODAY'S / SPECIFIC DATE TRIP COUNT PER STAFF
// ========================================
async function loadDailyTripCount() {
    const tbody = document.querySelector("#dailyCountTable tbody");
    const grandTotalEl = document.getElementById("grandTotalTrips");
    const dateInput = document.getElementById("tripDateFilter");
    if (!tbody) return;

    let apiUrl = '/api/stats/daily-count';

    if (dateInput && dateInput.value) {
        const [year, month, day] = dateInput.value.split('-');
        const dateObj = new Date(year, month - 1, day);
        const formattedDate = dateObj.toLocaleDateString();
        apiUrl += `?date=${encodeURIComponent(formattedDate)}`;
    }

    try {
        const res = await fetch(apiUrl);
        const data = await res.json();
        
        tbody.innerHTML = "";
        let totalSum = 0;

        if (data.length === 0) {
            tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; padding: 10px; color: red;">No records found for this date.</td></tr>`;
            if (grandTotalEl) grandTotalEl.textContent = "Total Trips: 0";
            return;
        }

        data.forEach(item => {
            totalSum += item.totalTrips;
            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td style="padding: 8px;">${item.employeeId}</td>
                <td style="padding: 8px;">${item.name || '---'}</td>
                <td style="padding: 8px;">${item.department || '---'}</td>
                <td style="padding: 8px; font-weight: bold; color: green;">${item.totalTrips} times</td>
            `;
            tbody.appendChild(tr);
        });

        if (grandTotalEl) {
            grandTotalEl.textContent = `Total Trips: ${totalSum}`;
        }
    } catch (err) {
        console.error("Error loading daily trip count:", err);
    }
}

async function updateDashboardStats() {
    try {
        const staffRes = await fetch('/api/staff');
        const staffList = await staffRes.json();

        const attRes = await fetch('/api/attendance');
        const attendance = await attRes.json();

        const totalStaffEl = document.getElementById("totalStaff");
        const insideStaffEl = document.getElementById("insideStaff");
        const todayExitsEl = document.getElementById("todayExits");
        const todayRecordsEl = document.getElementById("todayRecords");

        if (totalStaffEl) totalStaffEl.textContent = staffList.length;
        
        const today = new Date().toLocaleDateString();
        const todayRows = attendance.filter(a => a.date === today);
        const insideCount = todayRows.filter(a => a.status === "Inside").length;
        const exitCount = todayRows.filter(a => a.status === "Exited").length;

        if (insideStaffEl) insideStaffEl.textContent = insideCount;
        if (todayExitsEl) todayExitsEl.textContent = exitCount;
        if (todayRecordsEl) todayRecordsEl.textContent = todayRows.length;
    } catch (err) {
        console.error("Error updating stats from database:", err);
    }
}

function searchTable() {
    const input = document.getElementById("searchBox");
    const filter = input.value.toLowerCase();
    const rows = document.querySelectorAll("#attendanceTable tbody tr");

    rows.forEach(row => {
        const text = row.textContent.toLowerCase();
        row.style.display = text.includes(filter) ? "" : "none";
    });
}

function logout() {
    if (confirm("Are you sure you want to exit?")) {
        alert("Thank you for using University Staff Monitoring System.");
        window.close();
    }
}

// ========================================
// 8. SEARCH EMPLOYEE FULL ATTENDANCE HISTORY
// ========================================
async function searchEmployeeHistory() {
    const inputEl = document.getElementById("searchEmployeeInput");
    const tbody = document.querySelector("#employeeHistoryTable tbody");
    
    if (!inputEl || !tbody) return;
    
    const queryText = inputEl.value.trim();
    if (!queryText) {
        alert("Please enter a Name or Employee ID to search!");
        return;
    }

    try {
        const response = await fetch(`/api/attendance/search?q=${encodeURIComponent(queryText)}`);
        const records = await response.json();
        
        tbody.innerHTML = "";

        if (records.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: red;">No records found for "${queryText}"</td></tr>`;
            return;
        }

        records.forEach(row => {
            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td>${row.employeeId}</td>
                <td>${row.name || '---'}</td>
                <td>${row.date}</td>
                <td>${row.entryTime || '---'}</td>
                <td>${row.exitTime || '---'}</td>
                <td>${row.timeInside || '---'}</td>
                <td><span class="badge ${row.status === 'Inside' ? 'in' : 'out'}">${row.status}</span></td>
            `;
            tbody.appendChild(tr);
        });

    } catch (err) {
        console.error("Error searching employee history:", err);
        alert("Server error during search.");
    }
}
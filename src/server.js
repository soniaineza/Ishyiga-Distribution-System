const path = require("path");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const ExcelJS = require("exceljs");
const db = require("./db");

const app = express();
const PORT = process.env.PORT || 3001;

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "..", "views"));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(
  session({
    secret: "ishyiga-distribution-secret",
    resave: false,
    saveUninitialized: false
  })
);
app.use(express.static(path.join(__dirname, "..", "public")));

function ensureAuth(req, res, next) {
  if (!req.session.user) return res.redirect("/");
  next();
}

function ensureRole(role) {
  return (req, res, next) => {
    if (!req.session.user || req.session.user.role !== role) {
      return res.status(403).send("Forbidden");
    }
    next();
  };
}

function buildFilterClause(query, values) {
  const where = [];

  if (query.district) {
    where.push("c.district = ?");
    values.push(query.district);
  }
  if (query.sector) {
    where.push("c.sector = ?");
    values.push(query.sector);
  }
  if (query.village) {
    where.push("c.village = ?");
    values.push(query.village);
  }
  if (query.agent_id) {
    where.push("c.given_by = ?");
    values.push(query.agent_id);
  }
  if (query.from_date) {
    where.push("date(c.given_at) >= date(?)");
    values.push(query.from_date);
  }
  if (query.to_date) {
    where.push("date(c.given_at) <= date(?)");
    values.push(query.to_date);
  }

  return where.length ? `WHERE ${where.join(" AND ")}` : "";
}

app.get("/", (req, res) => {
  if (req.session.user) {
    return res.redirect(req.session.user.role === "admin" ? "/admin" : "/agent");
  }
  res.render("login", { error: null });
});

app.post("/login", (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);

  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).render("login", { error: "Invalid username or password." });
  }

  req.session.user = {
    id: user.id,
    username: user.username,
    fullName: user.full_name,
    role: user.role
  };

  res.redirect(user.role === "admin" ? "/admin" : "/agent");
});

app.post("/logout", ensureAuth, (req, res) => {
  req.session.destroy(() => {
    res.redirect("/");
  });
});

app.get("/agent", ensureAuth, ensureRole("agent"), (req, res) => {
  res.render("agent", { user: req.session.user });
});

app.get("/admin", ensureAuth, ensureRole("admin"), (req, res) => {
  const agents = db.prepare("SELECT id, full_name FROM users WHERE role = 'agent'").all();
  res.render("admin", { user: req.session.user, agents });
});

app.post("/api/citizens", ensureAuth, ensureRole("agent"), (req, res) => {
  const { national_id, full_name, village, sector, district, phone } = req.body;

  if (!national_id || !full_name || !village || !sector || !district) {
    return res.status(400).json({ error: "National ID, name, village, sector and district are required." });
  }

  const existing = db.prepare("SELECT id FROM citizens WHERE national_id = ?").get(national_id.trim());
  if (existing) {
    return res.status(409).json({ error: "Citizen with this National ID already exists." });
  }

  db.prepare(`
    INSERT INTO citizens (national_id, full_name, village, sector, district, phone, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    national_id.trim(),
    full_name.trim(),
    village.trim(),
    sector.trim(),
    district.trim(),
    phone ? phone.trim() : null,
    req.session.user.id
  );

  return res.json({ message: "Citizen registered successfully." });
});

app.get("/api/citizens/:nationalId", ensureAuth, ensureRole("agent"), (req, res) => {
  const citizen = db.prepare(`
    SELECT c.*, u.full_name AS given_by_name
    FROM citizens c
    LEFT JOIN users u ON c.given_by = u.id
    WHERE c.national_id = ?
  `).get(req.params.nationalId.trim());

  if (!citizen) {
    return res.status(404).json({ error: "Citizen not found." });
  }

  return res.json(citizen);
});

app.post("/api/distributions/confirm", ensureAuth, ensureRole("agent"), (req, res) => {
  const { national_id } = req.body;
  if (!national_id) {
    return res.status(400).json({ error: "National ID is required." });
  }

  const citizen = db.prepare("SELECT * FROM citizens WHERE national_id = ?").get(national_id.trim());
  if (!citizen) return res.status(404).json({ error: "Citizen not found." });

  if (citizen.status === "received") {
    return res.status(409).json({ error: "This citizen has already received Isyiga." });
  }

  db.prepare(`
    UPDATE citizens
    SET status = 'received',
        given_at = CURRENT_TIMESTAMP,
        given_by = ?
    WHERE id = ?
  `).run(req.session.user.id, citizen.id);

  return res.json({ message: "Distribution confirmed successfully." });
});

app.get("/api/reports/summary", ensureAuth, ensureRole("admin"), (req, res) => {
  const totalRegistered = db.prepare("SELECT COUNT(*) AS count FROM citizens").get().count;
  const totalServed = db.prepare("SELECT COUNT(*) AS count FROM citizens WHERE status = 'received'").get().count;
  const remaining = totalRegistered - totalServed;

  return res.json({
    total_registered: totalRegistered,
    total_served: totalServed,
    remaining
  });
});

app.get("/api/reports/records", ensureAuth, ensureRole("admin"), (req, res) => {
  const values = [];
  const whereClause = buildFilterClause(req.query, values);
  const records = db.prepare(`
    SELECT c.national_id, c.full_name, c.village, c.sector, c.district, c.phone, c.status, c.given_at, u.full_name AS employee
    FROM citizens c
    LEFT JOIN users u ON c.given_by = u.id
    ${whereClause}
    ORDER BY c.created_at DESC
  `).all(...values);

  return res.json({ records });
});

app.get("/api/reports/export", ensureAuth, ensureRole("admin"), async (req, res) => {
  const values = [];
  const whereClause = buildFilterClause(req.query, values);
  const records = db.prepare(`
    SELECT c.national_id, c.full_name, c.village, c.sector, c.district, c.phone, c.status, c.given_at, u.full_name AS employee
    FROM citizens c
    LEFT JOIN users u ON c.given_by = u.id
    ${whereClause}
    ORDER BY c.created_at DESC
  `).all(...values);

  const format = req.query.format === "excel" ? "excel" : "csv";

  if (format === "csv") {
    const header = "National ID,Full Name,Village,Sector,District,Phone,Status,Given At,Employee";
    const rows = records.map((r) =>
      [
        r.national_id,
        r.full_name,
        r.village,
        r.sector,
        r.district,
        r.phone || "",
        r.status,
        r.given_at || "",
        r.employee || ""
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(",")
    );

    const csv = [header, ...rows].join("\n");
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", "attachment; filename=ishyiga-report.csv");
    return res.send(csv);
  }

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Isyiga Report");
  sheet.columns = [
    { header: "National ID", key: "national_id", width: 20 },
    { header: "Full Name", key: "full_name", width: 24 },
    { header: "Village", key: "village", width: 18 },
    { header: "Sector", key: "sector", width: 18 },
    { header: "District", key: "district", width: 18 },
    { header: "Phone", key: "phone", width: 18 },
    { header: "Status", key: "status", width: 16 },
    { header: "Given At", key: "given_at", width: 24 },
    { header: "Employee", key: "employee", width: 22 }
  ];
  records.forEach((r) => sheet.addRow(r));

  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader("Content-Disposition", "attachment; filename=ishyiga-report.xlsx");
  await workbook.xlsx.write(res);
  res.end();
});

app.listen(PORT, () => {
  console.log(`Isyiga system running on http://localhost:${PORT}`);
});

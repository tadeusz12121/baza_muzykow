require("dotenv").config();
const heicConvert = require("heic-convert");
const crypto = require("node:crypto");
const express = require("express");

const app = express();
const bcrypt = require("bcrypt");
const session = require("express-session");
const multer = require("multer");
const path = require("path");
const fs = require("fs")
const MongoStore = require("connect-mongo").default;
const rateLimit = require("express-rate-limit");
const sharp = require("sharp");
const { Resend } = require("resend");
const resend = new Resend(process.env.RESEND_API_KEY);
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const sessionMiddleware = session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,

    store: MongoStore.create({
        mongoUrl: process.env.MONGO_URL
    }),

    cookie: {
        maxAge: 1000 * 60 * 60 * 24 * 30
    }


});

app.use(sessionMiddleware);


const mongo = require("mongodb");
const MongoClient = mongo.MongoClient;

const url = process.env.MONGO_URL;
const client = new MongoClient(url);
const MAX_TEXT_CHARACTERS = 500;
const MAX_PROFILE_CHARACTERS = 300;
const MAX_NAME_CHARACTERS = 30;
const MAX_SURNAME_CHARACTERS = 50;

function exceedsTextLength(value, maxCharacters = MAX_TEXT_CHARACTERS) {
    if (value == null) return false;
    if (typeof value !== "string") return true;

    return Array.from(value.replace(/\r\n?/g, "\n")).length > maxCharacters;
}

async function deleteRejectedUpload(file) {
    if (file) {
        await fs.promises.unlink(file.path);
    }
}


async function ensureIndexes() {
    try {
        await client.connect();
        const db = client.db("baza_muzykow");
        await db.collection("users").createIndex({ location: "2dsphere"});
        console.log("indeks geograficzny gotowy");

        const users = db.collection("users");
        await users.updateMany({ isMusician: { $exists: false } }, { $set: { isMusician: true } });
        await users.updateMany({ isSound: { $exists: false } }, { $set: { isSound: false } });
        await users.updateMany({ isAdmin: { $exists: false } }, { $set: { isAdmin: false } });
        await users.updateMany({ isDev: { $exists: false } }, { $set: { isDev: false } });
        console.log("pola ról uzupełnione");

    } catch (err) {
        console.error("blad tworzenia indeksu:", err);

    }
    
}
ensureIndexes();
const uploadDir = path.join(__dirname, "uploads/profile");

if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });


}





const storage = multer.diskStorage({
    destination: uploadDir,
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname);
        cb(null, Date.now() + ext); 
    }
})
const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024},
    fileFilter: (req, file, cb) => {
        const allowedExtensions =  /jpeg|jpg|png|webp|gif|bmp|heic|heif|avif|tiff|tif/;
        const allowedMimeTypes = /^image\/(jpeg|png|webp|gif|bmp|heic|heif|avif|tiff)$/;
        
        const extValid = allowedExtensions.test(path.extname(file.originalname).toLowerCase());
        const mimeValid = allowedMimeTypes.test(file.mimetype);

        if (extValid && mimeValid) {
            cb(null, true);

        

        } else {
            cb(new Error("Dozwolone formaty: JPG, PNG, WEBP, GIF, BMP, HEIC, HEIF, AVIF, TIFF"))
        }

    
    }
})


const chatUploadDir = path.join(__dirname, "uploads/chat");

if (!fs.existsSync(chatUploadDir)) {
    fs.mkdirSync(chatUploadDir, { recursive: true });

}
const chatUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowedMimeTypes = /^image\/(jpeg|png|webp|gif|bmp|heic|heif|avif|tiff)$/;
        if (allowedMimeTypes.test(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error("Dozwolone są tylko pliki obrazów"));
        }
    }
});

function isStoredChatImage(image) {
    return typeof image === "string" &&
        /^\/uploads\/chat\/[A-Za-z0-9_-]+\.webp$/.test(image) &&
        fs.existsSync(path.join(chatUploadDir, path.basename(image)));
}
 
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: "Zbyt wiele prób logowania. Spróbuj ponownie za 15 minut.",
    standardHeaders: true,
    legacyHeaders: false
     
});
const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    message: "Zbyt wiele rejestracji z tego adresu. Spróbuj później."
});




async function processDB() {
    

    try {
        await client.connect();

        const dbList = await client.db().admin().listDatabases();
        const db = client.db("baza_muzykow");
        const musicians = db.collection("musicians");
        console.log("Databases:");


        

    } catch (err) {
        console.error(err);
    } finally {
        await client.close();
    }
}

function parseInstruments(raw) {
    const arr = raw ? (Array.isArray(raw) ? raw : [raw]) : [];
    return [...new Set(arr.map(s => String(s).trim()).filter(Boolean))].slice(0, 20);
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#39;"
    })[character]);
}

function cleanProfileUrl(value, allowedHosts) {
    if (!value) return "";
    try {
        const u = new URL(String(value).trim());
        if (u.protocol !== "https:" && u.protocol !== "http:") return "";
        const host = u.hostname.replace(/^www\./, "");
        return allowedHosts.some(h => host === h || host.endsWith("." + h)) ? u.href : "";
    } catch {
        return "";
    }
}

const toArray = v => (v ? (Array.isArray(v) ? v : [v]) : []);

app.post("/register", async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).send("Nie jestes zalogowany");

    }
    if ([req.body.lookingFor, req.body.bio].some(value =>
        exceedsTextLength(value, MAX_PROFILE_CHARACTERS)
    )) {
        return res.status(400).send(`Opis i pole „Czego szukasz” mogą mieć maksymalnie ${MAX_PROFILE_CHARACTERS} znaków.`);
    }
    await client.connect();
    const db = client.db("baza_muzykow");
    const users = db.collection("users");

   

     const data = {
        lookingFor: req.body.lookingFor,
        bio: req.body.bio,
        city: req.body.city,
        level: req.body.level,
        instruments: parseInstruments(req.body.instruments),
        skills: toArray(req.body.skills),
        genres: toArray(req.body.genres),
        instagram:  cleanProfileUrl(req.body.instagram,  ["instagram.com"]),
        facebook:   cleanProfileUrl(req.body.facebook,   ["facebook.com", "fb.com"]),
        spotify:    cleanProfileUrl(req.body.spotify,    ["spotify.com", "spotify.link"]),
        soundcloud: cleanProfileUrl(req.body.soundcloud, ["soundcloud.com"])
     };

     if (req.body.lat && req.body.lng) {
        data.location = {
            type: "Point",
            coordinates: [parseFloat(req.body.lng), parseFloat(req.body.lat)]
        };
    }

    console.log("USER ID:", req.session.userId);

    await users.updateOne(
        { _id: new mongo.ObjectId(req.session.userId) },
        { $set: data }
    );
    res.redirect("/musicians.html");
    
})


app.post("/register-account", registerLimiter, upload.single("profilePicture"), async (req, res) => {
    if (
        exceedsTextLength(req.body.name, MAX_NAME_CHARACTERS) ||
        exceedsTextLength(req.body.surname, MAX_SURNAME_CHARACTERS)
    ) {
        try {
            await deleteRejectedUpload(req.file);
        } catch (error) {
            console.error("Nie udało się usunąć zdjęcia z odrzuconej rejestracji:", error);
            return res.status(500).send("Nie udało się przetworzyć rejestracji.");
        }
        return res.status(400).send(
            `Imię może mieć maksymalnie ${MAX_NAME_CHARACTERS} znaków, a nazwisko ${MAX_SURNAME_CHARACTERS}.`
        );
    }

    await client.connect();
    const db = client.db("baza_muzykow");
    const users = db.collection("users");

    const hash = await bcrypt.hash(req.body.password, 10);

    const user = {
        name: req.body.name,
        surname: req.body.surname,
        email: req.body.email,
        password: hash,
        profilePicture: req.file
            ? `/uploads/profile/${req.file.filename}`
            : null,

        isAdmin: false,
        isDev: false,
        isSound: false,
        isMusician: true
    };

    const result = await users.insertOne(user);
    req.session.userId = result.insertedId;
    res.redirect("/rejestracja.html");
})

app.post("/login", loginLimiter, async (req, res ) => {
    await client.connect();

    const db = client.db("baza_muzykow");
    const users = db.collection("users");

    const user = await users.findOne({

        email: req.body.email
    });
    if (!user) {
        return res.send("nieprawidlowy email lub haslo");
    }


    const passwordMatch = await bcrypt.compare(
        req.body.password,
        user.password
    );
    if (!passwordMatch) {
        return res.send("nieprawidlowy email lub haslo");
    }   

    req.session.userId = user._id;
    res.redirect("/musicians.html");


    
   
    console.log(user);

 
})


app.post("/edit-profile", upload.single("profilePicture"), async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).send("Nie jesteś zalogowany");
    }
    if (
        exceedsTextLength(req.body.name, MAX_NAME_CHARACTERS) ||
        exceedsTextLength(req.body.surname, MAX_SURNAME_CHARACTERS) ||
        exceedsTextLength(req.body.lookingFor, MAX_PROFILE_CHARACTERS) ||
        exceedsTextLength(req.body.bio, MAX_PROFILE_CHARACTERS)
    ) {
        try {
            await deleteRejectedUpload(req.file);
        } catch (error) {
            console.error("Nie udało się usunąć zdjęcia z odrzuconej edycji profilu:", error);
            return res.status(500).send("Nie udało się przetworzyć zmian profilu.");
        }
        return res.status(400).send(
            `Imię może mieć maksymalnie ${MAX_NAME_CHARACTERS} znaków, nazwisko ${MAX_SURNAME_CHARACTERS}, a opisy ${MAX_PROFILE_CHARACTERS}.`
        );
    }
    await client.connect();




    const db = client.db("baza_muzykow");
    const users = db.collection("users");

    const skills = req.body.skills
        ? Array.isArray(req.body.skills) ? req.body.skills : [req.body.skills]
        : [];

    const genres = req.body.genres
        ? Array.isArray(req.body.genres) ? req.body.genres : [req.body.genres]
        : [];


    const updateData = {
        name: req.body.name,
        surname: req.body.surname,
        city: req.body.city,
        instruments: parseInstruments(req.body.instruments),
        level: req.body.level,
        lookingFor: req.body.lookingFor,
        bio: req.body.bio,
        instagram:  cleanProfileUrl(req.body.instagram,  ["instagram.com"]),
        facebook:   cleanProfileUrl(req.body.facebook,   ["facebook.com", "fb.com"]),
        spotify:    cleanProfileUrl(req.body.spotify,    ["spotify.com", "spotify.link"]),
        soundcloud: cleanProfileUrl(req.body.soundcloud, ["soundcloud.com"]),
        skills: skills,
        genres: genres,
   
    };

    if (req.body.lat && req.body.lng) {
        updateData.location = {
            type: "Point",
            coordinates: [parseFloat(req.body.lng), parseFloat(req.body.lat)]
        };
    }

    if (req.file) {
        const oldUser = await users.findOne({ _id: new mongo.ObjectId(req.session.userId)});

        if (oldUser && oldUser.profilePicture) {
            const oldPath = path.join(__dirname, oldUser.profilePicture);
            fs.unlink(oldPath, err => {
                if (err) console.log("Nie udało się usunac starego zdjecia:", err);

            });

        }
        
        updateData.profilePicture =`/uploads/profile/${req.file.filename}`;

    }

  
    await users.updateOne(
        { _id: new mongo.ObjectId(req.session.userId)},
        { $set: updateData, $unset: { instrument: "", secinstrument: "" } }
    );


    res.redirect("/musicians.html")


});




app.get("/me", async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({
            error: "Nie jesteś zalogowany"
        });
    }

    await client.connect();

    const db = client.db("baza_muzykow");
    const users = db.collection("users");

    const user = await users.findOne({
        _id: new mongo.ObjectId(req.session.userId)
    });

    if (!user) {
        return res.status(404).json({
            error: "Nie znaleziono uzytkownika"

        });
    }

    res.json({
        name: user.name,
        surname: user.surname,
        city: user.city,
        instruments: user.instruments,
        instrument: user.instrument,
        secinstrument: user.secinstrument,
        level: user.level,
        lookingFor: user.lookingFor,
        skills: user.skills,
        genres: user.genres,
        profilePicture: user.profilePicture,
        bio: user.bio,
        instagram: user.instagram,
        facebook: user.facebook,
        spotify: user.spotify,
        soundcloud: user.soundcloud

    })

})

app.get("/notifications", async(req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({
            error: "Nie jesteś zalogowany"
        });
    }

    await client.connect();

    const db = client.db("baza_muzykow");
    const notifications = db.collection("notifications");

    const wynik = await notifications.find({
        userId: new mongo.ObjectId(req.session.userId),
        read: false
    }).toArray();
    res.json(wynik);
    
});
app.post("/notifications/read", async (req, res) => {
    if(!req.session.userId) {
        return res.status(401).json({
            error: "nie jestes zalogowany"
        });
    }

    await client.connect();

    const db = client.db("baza_muzykow");
    const notifications = db.collection("notifications");

    await notifications.deleteOne({
        _id: new mongo.ObjectId(req.body. notificationId),
        userId: new mongo.ObjectId(req.session.userId)

    });

    res.json({ success: true });
})


app.get("/musicians", async (req, res) => {
    await client.connect();

    const db = client.db("baza_muzykow");
    const musicians = db.collection("users");
    const filter = {};
    
    if (req.query.instrument) {
    filter.$or = [
        { instruments: req.query.instrument },
        { instrument: req.query.instrument },
        { secinstrument: req.query.instrument }
    ];
}
    if (req.query.level) {
        filter.level = req.query.level;
}
    if (req.query.city) {
        filter.city = {
            $regex: req.query.city,
            $options: "i"
        
        };
    }
    console.log("QUERY:", req.query);
    console.log("FILTER:", filter);

    const wynik = await musicians.find(filter, {
        projection: { password: 0, email: 0 }
    }).toArray();

    res.json(wynik);
});

app.get("/musicians/nearby", async (req,res) => {
    if (!req.session.userId) {
        return res.status(401).json({ error: "nie jestes zalogowany" });

    }

    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    const maxDistanceKm = parseFloat(req.query.radius) || 50;

    if (isNaN(lat) || isNaN(lng)) {
        return res.status(400).json({ error: "brak wspolrzednych lokalizacji "});

    }
    await client.connect();
    const db = client.db("baza_muzykow");
    const users = db.collection("users");

    const results = await users.aggregate([
        {
            $geoNear: {
                near: { type: "Point", coordinates: [lng, lat] },
                distanceField: "distanceMeters",
                maxDistance: maxDistanceKm * 1000,
                spherical: true,
                query: { _id: { $ne: new mongo.ObjectId(req.session.userId) } }
            }
        },
        { $project: { password: 0, email: 0 } },
        { $limit: 50 }
    ]).toArray();

    res.json(results);
});

app.get("/logout", (req, res) => {
    req.session.destroy(() => {
        res.redirect("/logowanie.html");
    });
});

app.get("/messages/:userId", async (req, res) =>{

    if (!req.session.userId) {
        return res.status(401).json({
            error: "Nie jesteś zalogowany"
        });
    }
    await client.connect();
    const db = client.db("baza_muzykow");
    const messages = db.collection("messages");

    const myId = new mongo.ObjectId(req.session.userId);
    const otherId = new mongo.ObjectId(req.params.userId);

    const history = await messages.find({
        $or: [
            {
                senderId: myId,
                receiverId: otherId

            },
            {
                senderId: otherId,
                receiverId: myId
            }
        ]
    }).sort({ createdAt: 1 }).toArray();


    res.json(history.map(message => ({
        ...message,
        senderId: message.senderId.toString(),
        receiverId: message.receiverId.toString()
    })))


    
});


function reqiureLogin(req, res, next) {
    if (!req.session.userId) {
        return res.redirect("/logowanie.html");
    }

    next();
}

app.use((req, res, next) => {
    const protectedPages = ["/musicians.html", "/group-chat.html", "/chat.html", "/edit-profile.html", "/notifications.html"];

    if (protectedPages.includes(req.path) && !req.session.userId) {
        return res.redirect("/logowanie.html?reason=notLoggedIn");

    }

    next();
});

app.post("/group-chat-upload", (req, res, next) => {
    if (!req.session.userId) {
        return res.status(401).json({ error: "Nie jesteś zalogowany." });
    }
    next();
}, chatUpload.single("image"), async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: "Nie wybrano zdjęcia." });
    }

    try {
        let imageBuffer = req.file.buffer;
        if (req.file.mimetype === "image/heic" || req.file.mimetype === "image/heif") {
            imageBuffer = await heicConvert({
                buffer: imageBuffer,
                format: "JPEG",
                quality: 0.8
            });
        }

        const filename = `${Date.now()}-${crypto.randomUUID()}.webp`;
        const outputPath = path.join(chatUploadDir, filename);
        await sharp(imageBuffer, { limitInputPixels: 40_000_000 })
            .rotate()
            .resize({ width: 1280, withoutEnlargement: true })
            .webp({ quality: 75 })
            .toFile(outputPath);

        res.json({ image: `/uploads/chat/${filename}` });
    } catch (error) {
        console.error("Błąd przetwarzania zdjęcia do czatu:", error);
        res.status(500).json({
            error: "Nie udało się przetworzyć zdjęcia. Spróbuj wybrać inny plik."
        });
    }
});
app.get("/group-messages", async (req, res) => {

    if (!req.session.userId) {
        return res.status(401).json({
            error: "Nie jesteś zalogowany"
        });

    }
    await client.connect();
     
    const db = client.db("baza_muzykow");
    const messages = db.collection("groupMessages");
    const users = db.collection("users");

    const history = await messages
        .find({})
        .sort({ createdAt: -1 })
        .limit(200)
        .toArray();
    history.reverse();


    const userIds = history.map(message => message.senderId);

    const userList = await users.find({
        _id: { $in: userIds }
        
    }).toArray();

    const result = history.map(message => {

        const user = userList.find(
            user => user._id.toString() === message.senderId.toString()

        );

        return {
            id: message._id.toString(),
            message: message.message,
            image: message.image,
            createdAt: message.createdAt,
            senderId: message.senderId.toString(),

            name: user ? user.name : "Nieznany",
            surname: user ? user.surname : "",
            city: user ? user.city : "",
            isAdmin: !!user?.isAdmin,
            isDev: !!user?.isDev,
            isSound: !!user?.isSound,
            isMusician: user ? (user.isMusician ?? true) : false


        };
    });

    res.json(result);
});


app.post("/contact", async (req,res) => {
    if (exceedsTextLength(req.body?.message)) {
        return res.status(400).json({
            message: `Wiadomość może mieć maksymalnie ${MAX_TEXT_CHARACTERS} znaków.`
        });
    }

    try {
        await client.connect();

        const db = client.db("baza_muzykow");
        const contact = db.collection("contact");

        await contact.insertOne({
            name: req.body.name,
            email: req.body.email,
            message: req.body.message,
            createdAt: new Date()

        });
        res.json({
            message:"wiadomosc zostala wyslana!"

        });

    
    } catch (err) {
        console.log(err);

        res.status(500).json({
            message:"nie udało się wysłać wiadomośći."
        });
        
    }
});


app.use(express.static("."));




app.use("/uploads", express.static("uploads"));
//processDB();
app.use(express.static("."));

const http = require("http");
const server = http.createServer(app);

const { Server } = require("socket.io");
const { log, error } = require("console");
const io = new Server(server);
io.engine.use(sessionMiddleware);


io.on("connection", (socket) => {
    const userId = socket.request.session.userId;

    console.log("uzytkownik połączony:", userId);


    if (!userId) {
        socket.disconnect();
        return;
    }

    socket.on("private message", async (payload = {}) => {
        const { receiverId, message } = payload ?? {};
        if (typeof message !== "string" || exceedsTextLength(message)) {
            socket.emit("private message error", {
                message: `Wiadomość może mieć maksymalnie ${MAX_TEXT_CHARACTERS} znaków.`
            });
            return;
        }

        await client.connect();

        const db = client.db("baza_muzykow");
        const users = db.collection("users");
        
        const sender = await users.findOne({
            _id: new mongo.ObjectId(userId)
        });

        const recipient = await users.findOne({
            _id: new mongo.ObjectId(receiverId)
        });


        const messages = db.collection("messages");

        await messages.insertOne({


            senderId: new mongo.ObjectId(userId),
            receiverId: new mongo.ObjectId(receiverId),
            message: message,
            createdAt: new Date()

        });

        if (sender && recipient && recipient.email) {
    try {
        const emailLimits = db.collection("emailLimits");

        const lastEmail = await emailLimits.findOne({
            userId: new mongo.ObjectId(receiverId)
        });

        const fifteenMinutes = 15 * 60 * 1000;

        const canSendEmail = !lastEmail ||
            (Date.now() - new Date(lastEmail.lastSentAt).getTime()) >= fifteenMinutes;

        if (canSendEmail) {
            const senderPictureUrl = sender.profilePicture
            ? `https://www.jamly.pl${sender.profilePicture}`
            : "https://www.jamly.pl/default-avatar.png";

            const { data, error } = await resend.emails.send({
                from: "Jamly <powiadomienia@notifications.jamly.pl>",
                to: recipient.email,
                subject: `${sender.name} wysłał Ci wiadomość na Jamly`,
            
                html: `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Document</title>
</head>
<body>
    <style>
        body {
            background-color:#15151b;
        }
        h2 {
            margin-top: 20px;;
            color: white;
            font-family: Arial, Helvetica, sans-serif;
            text-align: center;


        }
        p {
            text-align: center;
            color: white;
            font-family: Arial, Helvetica, sans-serif;
            margin-bottom: 30px;
        }
        .a2 {
            text-decoration: none;
            color:#fbfbfb;
            font-family: Arial, Helvetica, sans-serif;
            margin: 10px;
            padding: 10px;
            border-radius: 10px;
            background-color: rgb(35, 35, 34);
            border: 1px solid rgb(255, 255, 253);
           

        }
        .main {
             text-align: center;
             display: block;
           
            

        }


.navbar {
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
    background-color: #0f0f1a;
   
    color: #f5d054;
    min-height: 70px;
    padding: 10px;
    
}


.nav-links{
    gap:70px;
    margin: 10px;
    padding: 20px;
    display: flex;
    
   
}
.navbar a {
    font-family: Arial, Helvetica, sans-serif;
    text-decoration: none;
    color:#f0e6d8;
    
}

.hamburger {
    display: none;
    background: none;
    border:none;
    color: rgb(207, 145, 88);
    font-size: 28px;
    cursor:pointer;
    padding: 0;
    margin: 0;

    line-height: 1;

}
@media (max-width: 768px) {
    .navbar {
        justify-content: space-between;
        padding: 0 20px;
        
    }



    .hamburger {
        display: block;
       
    }
    .nav-links {
        display:none;
        flex-direction: column;
        position:absolute;
        top:70px;
        left: 0;
        width: 100%;
        background-color: #15151b;
        padding: 20px;
        gap: 15px;
        z-index: 10;
    }

    .nav-links.open {
        display:flex;
    }
}

.hamburger:hover {
    background-color: transparent;
    color: rgb(218, 217, 214);
}
    </style>
    <header>
    <nav class="navbar">

        <div class="logo">JAMLY</div>

        <button class="hamburger" onclick="document.querySelector('.nav-links').classList.toggle('open')">
             ☰
        </button>

        <div class="nav-links">
            <a href="/index.html">Main page</a>
            <a href="/musicians.html">Musicians</a>
            <a href="/group-chat.html">Czat społeczności</a>
            <a href="/contact.html">Contact</a>
            <a href="/logowanie.html">Sign in</a>
             
</div>

    </nav>
 </header>
    <h2>Masz nową wiadomość!</h2>
    <div style="text-align:center; margin: 25px 0;">
    <img
        src="${escapeHtml(senderPictureUrl)}"
        alt="Zdjęcie profilowe"
        width="90"
        height="90"
        style="
            width:90px;
            height:90px;
            border-radius:50%;
            object-fit:cover;
            display:block;
            margin:0 auto 15px;
        "
    >

    <p>
        <strong>${escapeHtml(sender.name)} ${escapeHtml(sender.surname || "")}</strong>
        wysłał/a Ci wiadomość.
    </p>
</div>
<div class="main">
    <a class="a2" href="https://www.jamly.pl/chat.html?userId=${sender._id}">
        Otwórz rozmowę
    </a>
    </div>
<hr style="border: 0; border-top: 1px solid #333; margin: 30px 0;">

<p style="font-size: 12px; color: #888; text-align: center;">
    Ta wiadomość została wygenerowana automatycznie.
    Prosimy na nią nie odpowiadać.
</p>

<p style="font-size: 12px; color: #888; text-align: center;">
    © 2026 Jamly
</p>
    
</body>
</html>`
            });

            if (error) {
                console.error("Błąd Resend:", error);
            } else {
                await emailLimits.updateOne(
                    { userId: new mongo.ObjectId(receiverId) },
                    {
                        $set: { lastSentAt: new Date() }
                    },
                    { upsert: true }
                );

                console.log("Mail przyjęty przez Resend:", data);
            }
        }

    } catch (err) {
        console.error("Błąd wysyłania maila:", err);
    }
}

        const notifications = db.collection("notifications");

        await notifications.insertOne ({
            userId: new mongo.ObjectId(receiverId),
            senderId: new mongo.ObjectId(userId),
            type: "message",
            read: false,
            createdAt: new Date()

        });



        io.to(`user:${receiverId}`).emit("private message", {
            senderId: userId.toString(),
            message: message
    });

        io.to(`user:${userId}`).emit("private message", {
            senderId: userId.toString(),
            message: message
    });


      
    });

    socket.on("group message", async (payload = {}, acknowledge) => {
        const reply = typeof acknowledge === "function" ? acknowledge : () => {};
        const fail = message => {
            socket.emit("group message error", { message });
            reply({ ok: false, message });
        };
        const { message, image } = payload ?? {};

        if (typeof message !== "string" || exceedsTextLength(message)) {
            return fail(`Wiadomość może mieć maksymalnie ${MAX_TEXT_CHARACTERS} znaków.`);
        }
        if (image != null && !isStoredChatImage(image)) {
            return fail("Nieprawidłowy obraz. Wyślij go ponownie.");
        }

        const cleanMessage = message.trim();
        if (!cleanMessage && !image) {
            return fail("Wpisz wiadomość lub wybierz zdjęcie.");
        }

        try {
            await client.connect();
            const db = client.db("baza_muzykow");
            const users = db.collection("users");
            const sender = await users.findOne({
                _id: new mongo.ObjectId(userId)
            });
            if (!sender) {
                return fail("Nie udało się ustalić nadawcy wiadomości.");
            }

            const createdAt = new Date();
            const storedMessage = {
                senderId: new mongo.ObjectId(userId),
                message: cleanMessage,
                image: image ?? null,
                createdAt
            };
            const result = await db.collection("groupMessages").insertOne(storedMessage);
            const messageForClients = {
                id: result.insertedId.toString(),
                senderId: userId.toString(),
                name: sender.name ?? "Nieznany",
                surname: sender.surname ?? "",
                message: storedMessage.message,
                image: storedMessage.image,
                createdAt
            };

            io.emit("group message", messageForClients);
            reply({ ok: true });
        } catch (error) {
            console.error("Błąd zapisywania wiadomości grupowej:", error);
            fail("Nie udało się wysłać wiadomości. Spróbuj ponownie.");
        }
    });

    socket.join(`user:${userId}`);


    socket.on("disconnect", () => {
        console.log("uzytkownik rozlaczony:", userId);

    });

});

app.use((req, res, next) => {
    res.status(404).sendFile(path.join(__dirname, "404.html"));

});

app.use((err, req, res, next) => {
    if (req.path === "/group-chat-upload") {
        const message = err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
            ? "Plik jest za duży. Maksymalny rozmiar to 10MB."
            : err.message;
        return res.status(400).json({ error: message });
    }

    if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
            return res.status(400).send("Plik jest za duży. Maksymalny rozmiar to 10MB.");
        }
        return res.status(400).send("Błąd przesyłania pliku: " + err.message);
    } else if (err) {
        return res.status(400).send(err.message);
    }
    next();
});

server.listen(process.env.PORT || 3000);
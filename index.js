import express from "express";
import cors from "cors";
import jwt from "jsonwebtoken";
import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";

const app = express();
const port = process.env.PORT || 8000;
const jwtSecret = process.env.JWT_SECRET || "dev-secret-change-in-production";

const allowedOrigins = [
  "http://localhost:3000",
  ...(process.env.CLIENT_URL
    ? process.env.CLIENT_URL.split(",").map((url) => url.trim()).filter(Boolean)
    : []),
];

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      const isAllowed =
        allowedOrigins.includes(origin) || origin.endsWith(".vercel.app");
      if (isAllowed) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
  })
);
app.use(express.json());

const uri = process.env.MONGODB_URI;
const client = uri ? new MongoClient(uri) : null;

let isConnected = false;
let eventsCollection;
let joinedEventsCollection;
let usersCollection;

async function connectToMongoDB() {
  if (isConnected && eventsCollection && joinedEventsCollection && usersCollection) {
    return;
  }
  if (!client) {
    throw new Error("MONGODB_URI is not defined in environment variables.");
  }

  await client.connect();
  isConnected = true;

  const db = client.db(process.env.DB_NAME || "social_development_db");
  eventsCollection = db.collection("events");
  joinedEventsCollection = db.collection("joinedEvents");
  usersCollection = db.collection("users");
}

app.use(async (req, res, next) => {
  try {
    await connectToMongoDB();
    next();
  } catch (err) {
    console.error("MongoDB connection error:", err);
    res.status(500).json({ message: "Database connection failed." });
  }
});

function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res
      .status(401)
      .json({ message: "Unauthorized access. Token missing." });
  }

  const token = authHeader.split(" ")[1];
  try {
    const decoded = jwt.verify(token, jwtSecret);
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired token." });
  }
}

function getStartOfToday() {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now;
}

app.get("/", (req, res) => {
  res.send("Social Development Events Platform Server is running.");
});

app.post("/api/auth/token", async (req, res) => {
  try {
    const { email, name, photoURL = "", role = "user" } = req.body;
    if (!email) {
      return res
        .status(400)
        .json({ message: "Email is required to issue token." });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const displayName = (name && name.trim()) || normalizedEmail.split("@")[0];

    await usersCollection.updateOne(
      { email: normalizedEmail },
      {
        $set: {
          email: normalizedEmail,
          name: displayName,
          photoURL: photoURL.trim(),
          role,
          lastLoginAt: new Date(),
        },
        $setOnInsert: {
          createdAt: new Date(),
        },
      },
      { upsert: true }
    );

    const token = jwt.sign(
      { email: normalizedEmail, name: displayName, role },
      jwtSecret,
      { expiresIn: "7d" }
    );

    res.json({ token });
  } catch (err) {
    console.error("Auth token error:", err);
    res
      .status(500)
      .json({ message: "Failed to save user and issue token." });
  }
});

app.get("/api/events/recent", async (req, res) => {
  try {
    const today = getStartOfToday();
    const events = await eventsCollection
      .find({ eventDate: { $gte: today } })
      .sort({ eventDate: 1 })
      .limit(6)
      .toArray();

    res.json(events);
  } catch (err) {
    res
      .status(500)
      .json({ message: "Failed to fetch recent upcoming events." });
  }
});

app.get("/api/events", async (req, res) => {
  try {
    const today = getStartOfToday();
    const { eventType, type, search } = req.query;
    const category = eventType || type;

    const query = { eventDate: { $gte: today } };
    if (category && category !== "All") {
      query.eventType = category;
    }
    if (search && search.trim()) {
      query.title = { $regex: search.trim(), $options: "i" };
    }

    const events = await eventsCollection
      .find(query)
      .sort({ eventDate: 1 })
      .toArray();

    res.json(events);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch upcoming events." });
  }
});

app.get("/api/events/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid event ID." });
    }

    const event = await eventsCollection.findOne({ _id: new ObjectId(id) });
    if (!event) {
      return res.status(404).json({ message: "Event not found." });
    }

    res.json(event);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch event details." });
  }
});

app.post("/api/events", verifyToken, async (req, res) => {
  try {
    const { title, description, eventType, thumbnail, location, eventDate } =
      req.body;

    if (
      !title ||
      !description ||
      !eventType ||
      !thumbnail ||
      !location ||
      !eventDate
    ) {
      return res
        .status(400)
        .json({ message: "All event fields are required." });
    }

    const parsedDate = new Date(eventDate);
    if (
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate < getStartOfToday()
    ) {
      return res
        .status(400)
        .json({ message: "Event date must be in the future." });
    }

    const newEvent = {
      title: title.trim(),
      description: description.trim(),
      eventType: eventType.trim(),
      thumbnail: thumbnail.trim(),
      location: location.trim(),
      eventDate: parsedDate,
      createdByEmail: req.user.email.toLowerCase(),
      createdAt: new Date(),
    };

    const result = await eventsCollection.insertOne(newEvent);
    res.status(201).json({
      message: "Event created successfully.",
      insertedId: result.insertedId,
      event: { _id: result.insertedId, ...newEvent },
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to create event." });
  }
});

app.get("/api/my-events", verifyToken, async (req, res) => {
  try {
    const userEmail = req.user.email.toLowerCase();
    const events = await eventsCollection
      .find({ createdByEmail: userEmail })
      .sort({ eventDate: 1 })
      .toArray();

    res.json(events);
  } catch (err) {
    res.status(500).json({ message: "Failed to load your events." });
  }
});

app.patch("/api/events/:id", verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid event ID." });
    }

    const existingEvent = await eventsCollection.findOne({
      _id: new ObjectId(id),
    });
    if (!existingEvent) {
      return res.status(404).json({ message: "Event not found." });
    }

    if (existingEvent.createdByEmail !== req.user.email.toLowerCase()) {
      return res
        .status(403)
        .json({ message: "You can only update your own events." });
    }

    const allowedFields = [
      "title",
      "description",
      "eventType",
      "thumbnail",
      "location",
      "eventDate",
    ];
    const updateData = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        if (field === "eventDate") {
          const parsedDate = new Date(req.body.eventDate);
          if (
            Number.isNaN(parsedDate.getTime()) ||
            parsedDate < getStartOfToday()
          ) {
            return res
              .status(400)
              .json({ message: "Event date must be in the future." });
          }
          updateData.eventDate = parsedDate;
        } else {
          updateData[field] = String(req.body[field]).trim();
        }
      }
    }

    const result = await eventsCollection.updateOne(
      { _id: new ObjectId(id) },
      { $set: updateData }
    );

    res.json({ message: "Event updated successfully.", result });
  } catch (err) {
    res.status(500).json({ message: "Failed to update event." });
  }
});

app.delete("/api/events/:id", verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid event ID." });
    }

    const existingEvent = await eventsCollection.findOne({
      _id: new ObjectId(id),
    });
    if (!existingEvent) {
      return res.status(404).json({ message: "Event not found." });
    }

    if (existingEvent.createdByEmail !== req.user.email.toLowerCase()) {
      return res
        .status(403)
        .json({ message: "You can only delete your own events." });
    }

    const result = await eventsCollection.deleteOne({ _id: new ObjectId(id) });
    res.json({ message: "Event deleted successfully.", result });
  } catch (err) {
    res.status(500).json({ message: "Failed to delete event." });
  }
});

app.post("/api/events/:id/join", verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid event ID." });
    }

    const event = await eventsCollection.findOne({ _id: new ObjectId(id) });
    if (!event) {
      return res.status(404).json({ message: "Event not found." });
    }

    const userEmail = req.user.email.toLowerCase();
    const alreadyJoined = await joinedEventsCollection.findOne({
      eventId: event._id.toString(),
      userEmail,
    });

    if (alreadyJoined) {
      return res
        .status(409)
        .json({ message: "You have already joined this event." });
    }

    const joinRecord = {
      eventId: event._id.toString(),
      eventTitle: event.title,
      eventType: event.eventType,
      thumbnail: event.thumbnail,
      location: event.location,
      eventDate: event.eventDate,
      userEmail,
      userName: req.body.userName || req.user.name || "Volunteer",
      joinedAt: new Date(),
    };

    const result = await joinedEventsCollection.insertOne(joinRecord);
    res.status(201).json({
      message: "Joined event successfully.",
      insertedId: result.insertedId,
      joinedEvent: { _id: result.insertedId, ...joinRecord },
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to join event." });
  }
});

app.get("/api/joined-events", verifyToken, async (req, res) => {
  try {
    const userEmail = req.user.email.toLowerCase();
    const joined = await joinedEventsCollection
      .find({ userEmail })
      .sort({ eventDate: 1 })
      .toArray();

    res.json(joined);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch joined events." });
  }
});

if (!process.env.VERCEL) {
  connectToMongoDB()
    .then(() => {
      app.listen(port, () => {
        console.log(`Server listening on port ${port}`);
      });
    })
    .catch((err) => {
      console.error("Failed to start server:", err);
      process.exit(1);
    });
}

export default app;

import express from "express";
import "dotenv/config";
import { MongoClient,ObjectId } from "mongodb";

const app = express();
const port = 8000;
app.use(express.json());

const client = new MongoClient(process.env.MONGODB_URI);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}


const mongoClient = await connectToMongoDB();;
const db = mongoClient.db('mission_scic');
const collection = db.collection('products');


app.get("/", (req, res) => {
  res.send("Hello World from PH..");
});

app.post("/products", async (req, res) => {
  const data = req.body;
  const result = await collection.insertOne(data);
  res.send(result);
});

app.get("/products", async (req, res) => {
  const result = await collection.find().toArray();
  res.send(result);
});

app.get("/products/:id", async (req, res) => {
  const id = req.params.id;
  const query = { _id: new ObjectId(id) };
  const result = await collection.findOne(query);
  res.send(result);
});

app.patch("/products/:id", async (req, res) => {
  const id = req.params.id;
  const updatedData = req.body;
  const filter = { _id: new ObjectId(id) };
  const updateDoc = {
    $set: updatedData,
  };
  const result = await collection.updateOne(filter, updateDoc);
  res.send(result);
});

app.delete("/products/:id", async (req, res) => {
  const id = req.params.id;
  const query = { _id: new ObjectId(id) };
  const result = await collection.deleteOne(query);
  res.send(result);
});


app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});

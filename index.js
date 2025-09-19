const express = require("express");
const cors = require("cors");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const app = express();
require("dotenv").config();
const port = process.env.PORT || 3000;
const admin = require("firebase-admin");

// middleware
app.use(cors());
app.use(express.json());

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@readracdb.chrussm.mongodb.net/?retryWrites=true&w=majority&appName=readRacDB`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    },
});

// =====================  -->  firebase token file added here  <--  =====================
const decodedKey = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8');
const serviceAccount = JSON.parse(decodedKey);
// const serviceAccount = require("./firebase-token-server.json");
admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
});

// =====================  -->  firebase token verification code end  <--  =====================


// verify access token
const verifyFirebaseToken = async (req, res, next) => {
    const authHeader = req.headers?.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).send({ message: "unauthorized access" });
    }

    const token = authHeader.split(" ")[1];

    try {
        const decoded = await admin.auth().verifyIdToken(token);
        console.log("decoded token", decoded);
        req.decoded = decoded;
        next();
    } catch (error) {
        return res.status(401).send({ message: "unauthorized access" });
    }
};

// this is for email verify email
const verifyTokenEmail = (req, res, next) => {
    if (req.params.email !== req.decoded.email) {
        return res.status(403).send({ message: "forbidden access" });
    }
    next();
};

async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        // await client.connect();

        // ============= creating API in this section =============
        const booksCollection = client.db("read_rac").collection("books");
        const reviewsCollection = client.db("read_rac").collection("reviews");
        const authorCollection = client.db("read_rac").collection("author");
        const bestSellingCollection = client
            .db("read_rac")
            .collection("bestSellingBooks");

        // get books data from the db
        app.get("/books", async (req, res) => {
            const cursor = booksCollection.find();
            const result = await cursor.toArray();
            res.send(result);
        });

        // get author data from the db
        app.get("/author", async (req, res) => {
            const cursor = authorCollection.find();
            const result = await cursor.toArray();
            res.send(result);
        });

        // get Best Selling Books data from the db
        app.get("/bestSellingBooks", async (req, res) => {
            const cursor = bestSellingCollection.find();
            const result = await cursor.toArray();
            res.send(result);
        });

        // get single book details
        app.get("/books/:id", async (req, res) => {
            const id = req.params.id;
            const query = { _id: new ObjectId(id) };
            const result = await booksCollection.findOne(query);
            res.send(result);
        });

        // GET popular books sorted by upvote (limit 9) this is for home page
        app.get("/popularBooks", async (req, res) => {
            try {
                const books = await booksCollection
                    .find()
                    .sort({ upvote: -1 }) // highest upvote first
                    .limit(9)
                    .toArray();

                res.send(books);
            } catch (err) {
                res.status(500).send({
                    error: "Failed to fetch popular books",
                });
            }
        });

        // get my posted books
        app.get("/myPostedBooks/:email", verifyFirebaseToken, verifyTokenEmail, async (req, res) => {
                const email = req.params.email;
                const query = { user_email: email };
                const result = await booksCollection.find(query).toArray();
                res.send(result);
        });

        // post data to the db
        app.post("/addNewBooks", verifyFirebaseToken, async (req, res) => {
            const newBooks = req.body;
            const result = await booksCollection.insertOne(newBooks);
            res.send(result);
        });

        // update the books data
        app.patch("/books/:id", async (req, res) => {
            try {
                const bookId = req.params.id;
                const {
                    book_title,
                    cover_photo,
                    total_page,
                    book_author,
                    book_category,
                    reading_status,
                    book_overview,
                } = req.body;

                // Try to use ObjectId only if it's a valid one
                let filter;
                if (ObjectId.isValid(bookId)) {
                    filter = { _id: new ObjectId(bookId) };
                } else {
                    filter = { _id: bookId }; // assume it's a string/UUID
                }

                const updateBook = {
                    $set: {
                        book_title,
                        cover_photo,
                        total_page,
                        book_author,
                        book_category,
                        reading_status,
                        book_overview,
                    },
                };

                const result = await booksCollection.updateOne(
                    filter,
                    updateBook
                );
                res.send(result);
            } catch (err) {
                console.error("Update failed:", err);
                res.status(500).send({ error: "Internal Server Error" });
            }
        });

        // upvote update
        app.patch("/books/:id/upvote", async (req, res) => {
            const bookId = req.params.id;

            try {
                const book = await booksCollection.findOne({
                    _id: new ObjectId(bookId),
                });

                if (!book) {
                    return res.status(404).send({ error: "Book not found" });
                }

                const result = await booksCollection.updateOne(
                    { _id: new ObjectId(bookId) },
                    { $inc: { upvote: 1 } }
                );

                res.send(result);
            } catch (error) {
                console.error("Upvote error:", error);
                res.status(500).send({ error: "Failed to upvote" });
            }
        });

        // delete my posted books
        app.delete("/books/:id", async (req, res) => {
            const id = req.params.id;
            const query = { _id: new ObjectId(id) };
            const result = await booksCollection.deleteOne(query);
            res.send(result);
        });

        // =======================================================

        // GET all reviews for a specific book
        app.get("/reviews/:bookId", async (req, res) => {
            const bookId = req.params.bookId;
            const reviews = await reviewsCollection
                .find({ book_id: bookId })
                .toArray();
            res.send(reviews);
        });

        // POST a review (upsert if user already reviewed)
        app.post("/reviews", async (req, res) => {
            const { book_id, user_email, user_name, review_text } = req.body;
            const filter = { book_id, user_email };
            const updateDoc = {
                $set: {
                    user_name,
                    review_text,
                    timestamp: new Date(),
                },
            };
            const result = await reviewsCollection.updateOne(
                filter,
                updateDoc,
                { upsert: true }
            );
            res.send(result);
        });

        // DELETE a review
        app.delete("/reviews/:bookId/:userEmail", async (req, res) => {
            const { bookId, userEmail } = req.params;
            const result = await reviewsCollection.deleteOne({
                book_id: bookId,
                user_email: userEmail,
            });
            res.send(result);
        });

        // ========================================================
        // Send a ping to confirm a successful connection
        // await client.db("admin").command({ ping: 1 });
        console.log(
            "Pinged your deployment. You successfully connected to MongoDB!"
        );
    } finally {
        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);

// ================= This is default code on server setup =================
app.get("/", (req, res) => {
    res.send("Read-Rack Server is running!!");
});

app.listen(port, () => {
    console.log(`Example app listening on port : ------------ ${port}`);
});

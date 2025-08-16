const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');

// Load environment variables
dotenv.config();
const stripe = require('stripe')(process.env.PAYMENT_GATEWAY_KEY);

const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.fvalijd.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

async function run() {
    try {
        await client.connect();

        const db = client.db('parcelDB');
        const usersCollection = db.collection('users');
        const parcelCollection = db.collection('parcels');
        const paymentsCollection = db.collection('payments');

        app.post('/users',async (req,res)=>{
            const email = req.body.email;
            const userExists = await usersCollection.findOne({email})
            if (userExists){
                //update last log in
                return res.status(200).send({ message: 'User already exists', inserted:false });
            }
            const user = req.body;
            const result = await usersCollection.insertOne(user);
            res.send(result);
        })

        // Get all parcels
        app.get('/parcels', async (req, res) => {
            try {
                const userEmail = req.query.userEmail;
                const query = userEmail ? { created_by: userEmail } : {};

                const parcels = await parcelCollection
                    .find(query)
                    .sort({ creation_date: -1 })
                    .toArray();

                res.send(parcels);
            } catch (error) {
                console.error('Error fetching parcels:', error.message);
                res.status(500).send({ error: 'Failed to fetch parcels' });
            }
        });

        // Get single parcel
        app.get('/parcels/:id', async (req, res) => {
            const id = req.params.id;
            try {
                const parcel = await parcelCollection.findOne({ _id: new ObjectId(id) });
                if (!parcel) {
                    return res.status(404).send({ message: 'Parcel not found' });
                }
                res.send(parcel);
            } catch (err) {
                res.status(500).send({ message: 'Server error', error: err.message });
            }
        });

        // Create parcel
        app.post('/parcels', async (req, res) => {
            const newParcel = req.body;
            const result = await parcelCollection.insertOne(newParcel);
            res.send(result);
        });

        // Delete parcel
        app.delete('/parcels/:id', async (req, res) => {
            try {
                const id = req.params.id;
                const query = { _id: new ObjectId(id) };
                const result = await parcelCollection.deleteOne(query);
                res.send(result);
            } catch (error) {
                console.error('Error deleting parcel:', error.message);
                res.status(500).send({ error: 'Failed to delete parcel' });
            }
        });

        //For tracking
        app.post('/tracking/update', async (req, res) => {
            const { tracking_id, parcel_id, message, location, timestamp, updated_by='' } = req.body;

            if (!tracking_id || !parcel_id || !message || !timestamp || !updated_by) {
                return res.status(400).json({ error: 'tracking_id, parcel_id, message, timestamp and updated_by are required' });
            }

            try {
                const newUpdate = {
                    tracking_id,
                    parcel_id,
                    message,
                    location: location || null,
                    timestamp: new Date(timestamp),
                    updated_by,
                };

                await trackingCollection.insertOne(newUpdate);

                res.status(201).json({ message: 'Tracking update added successfully' });
            } catch (error) {
                console.error('Error adding tracking update:', error);
                res.status(500).json({ error: 'Failed to add tracking update' });
            }
        });


        // Get payments
        app.get('/payments', async (req, res) => {
            try {
                const userEmail = req.query.email;
                const query = userEmail ? { userEmail: userEmail } : {};
                const options = { sort: { paid_at: -1 } };

                const payments = await paymentsCollection
                    .find(query, options).toArray();

                res.send(payments);
            } catch (err) {

                console.error('Error fetching payment history', err);
                res.status(500).send({ message: 'Failed to get payments' });

            }
        });

        // Handle payment  //POST: Record payment and update parcel status
        app.post('/payments', async (req, res) => {
            try {
                const { parcelId, userEmail, amount, paymentMethod, transactionId } = req.body;
                const parcelObjectId = new ObjectId(parcelId);

                // 1. Update parcel
                const updateResult = await parcelCollection.updateOne(
                    { _id: parcelObjectId },
                    { $set: { payment_status: 'paid' } }
                );
                if (updateResult.modifiedCount === 0) {
                    return res.status(404).send({ message: 'Parcel not found or already paid' });
                }

                // 2. Insert payment
                const paymentDoc = {
                    parcelId,
                    userEmail,
                    amount,
                    transactionId,
                    paymentMethod,
                    paid_at_string: new Date().toISOString(),
                    paid_at: new Date(),
                };
                const paymentResult = await paymentsCollection.insertOne(paymentDoc);

                // 3. Success response
                res.send({
                    message: 'Payment recorded successfully',
                    paymentId: paymentResult.insertedId,
                    parcelUpdated: updateResult.modifiedCount > 0
                });

            } catch (err) {
                console.log('Payment processing failed', err);
                res.status(500).send({ error: 'Failed to save payment record', details: err.message });
            }
        });

        // Stripe: create payment intent
        app.post('/create-payment-intent', async (req, res) => {
            const amountInCents = req.body.amountInCents;
            try {
                const paymentIntent = await stripe.paymentIntents.create({
                    amount: amountInCents,
                    currency: 'usd',
                    payment_method_types: ['card'],
                });
                res.json({ clientSecret: paymentIntent.client_secret });
            } catch (error) {
                res.status(500).json({ error: error.message });
            }
        });

        // Ping MongoDB
        await client.db("admin").command({ ping: 1 });
        console.log("Pinged your deployment. You successfully connected to MongoDB!");

    } catch (error) {
        console.error('Mongo connection or server error:', error);
    }
}

// ✅ Call run() outside the function
run().catch(console.dir);

// Root route
app.get('/', (req, res) => {
    res.send('Parcel website server is running!');
});

// Health check
app.get('/ping', (req, res) => {
    res.status(200).json({ message: 'pong' });
});

// Start the server
app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
});

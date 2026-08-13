const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const path = require('path');  // ✅ ADD THIS LINE
require('dotenv').config();
const cors = require('cors');


const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// ✅ ADD THIS - Serve frontend static files
app.use(express.static(path.join(__dirname, '../frontend')));

// Database connection
const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/elite-fpl');
    console.log('✅ MongoDB Connected');
  } catch (err) {
    console.error('❌ MongoDB Error:', err.message);
    setTimeout(connectDB, 5000);
  }
};

connectDB();

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/gameweeks', require('./routes/gameweeks'));
app.use('/api/leaderboard', require('./routes/leaderboard'));
app.use('/api/challenges', require('./routes/challenges'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/fpl', require('./routes/fpl'));

// Health check
app.get('/health', (req, res) => {
  res.json({ success: true, message: 'Elite FPL API is running' });
});

// ✅ ADD THIS - Catch-all route for frontend (MUST be after API routes)
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ success: false, message: err.message || 'Server error' });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});
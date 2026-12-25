'use strict';

require('dotenv').config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const diagnoseRoutes = require('./routes/diagnose');
const answerRoutes = require('./routes/answer');
const revealRoutes = require('./routes/reveal');
const { isConfigured, resolveModel } = require('./lib/groqClient');

const app = express();

// TRUST_PROXY = number of reverse proxies in front of the app (Render, Fly, Heroku, nginx: usually 1).
// Default 0: do not trust X-Forwarded-For, so clients cannot spoof their IP to dodge the rate limit.
const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY, 10);
if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) app.set('trust proxy', trustProxyHops);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // Tailwind Play CDN is loaded from cdn.tailwindcss.com and injects <style> at runtime.
        scriptSrc: ["'self'", 'https://cdn.tailwindcss.com'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null, // allow plain http://localhost
      },
    },
  })
);

app.use(express.json({ limit: '50kb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, groqConfigured: isConfigured(), model: resolveModel() });
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Slow down a little.' },
});
app.use('/api', apiLimiter, diagnoseRoutes, answerRoutes, revealRoutes);

app.use(express.static(path.join(__dirname, '..', 'public')));

// JSON error handler (malformed JSON, oversize bodies, etc.)
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ error: status === 413 ? 'Request too large.' : status < 500 ? 'Bad request.' : 'Server error.' });
});

const PORT = Number(process.env.PORT) || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`AlgoGap running at http://localhost:${PORT}`);
    console.log(isConfigured() ? 'Groq: configured' : 'Groq: GROQ_API_KEY not set (presets only)');
  });
}

module.exports = app;

const express = require('express');
const { requireApiAuth } = require('./apiHelpers');
const accountAndAiRoutes = require('./accountAndAiRoutes');
const chatAndRulesRoutes = require('./chatAndRulesRoutes');
const campaignAndIntegrationRoutes = require('./campaignAndIntegrationRoutes');

const router = express.Router();

router.use(requireApiAuth);

router.use(accountAndAiRoutes);
router.use(chatAndRulesRoutes);
router.use(campaignAndIntegrationRoutes);

router.use((req, res) => {
  res.status(404).json({
    ok: false,
    error: `Endpoint API tidak ditemukan: ${req.method} ${req.originalUrl}`
  });
});

module.exports = router;

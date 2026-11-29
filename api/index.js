'use strict';

const { createApp } = require('../lib/app');

const app = createApp({ port: process.env.PORT || 3000 });

module.exports = (req, res) => app(req, res);

"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.idempotencyKey = exports.sha256 = void 0;
const crypto_1 = require("crypto");
const sha256 = (input) => {
    const data = typeof input === 'string' || Buffer.isBuffer(input) ? input : JSON.stringify(input);
    return (0, crypto_1.createHash)('sha256').update(data).digest('hex');
};
exports.sha256 = sha256;
const idempotencyKey = (runId, step, payload) => (0, exports.sha256)(`${runId}::${step}::${(0, exports.sha256)(JSON.stringify(payload ?? {}))}`);
exports.idempotencyKey = idempotencyKey;
//# sourceMappingURL=hash.js.map
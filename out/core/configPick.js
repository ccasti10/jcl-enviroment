"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.pickConfigFile = pickConfigFile;
const path = __importStar(require("path"));
function segments(relativePath) {
    return relativePath.split(/[\\/]+/).filter(Boolean);
}
function isHiddenOrVendor(relativePath) {
    // Solo las carpetas: el archivo en sí no empieza con punto.
    return segments(relativePath).slice(0, -1).some(part => part.startsWith('.') || part === 'node_modules');
}
function pickConfigFile(absolutePaths, workspaceRoot) {
    const candidates = absolutePaths.map(absolute => ({
        absolute,
        relative: workspaceRoot ? path.relative(workspaceRoot, absolute) : absolute
    }));
    const visible = candidates
        .filter(candidate => !isHiddenOrVendor(candidate.relative))
        .sort((a, b) => segments(a.relative).length - segments(b.relative).length ||
        a.relative.localeCompare(b.relative));
    const chosen = visible[0]?.absolute;
    return {
        chosen,
        ignored: candidates.map(candidate => candidate.absolute).filter(absolute => absolute !== chosen)
    };
}
//# sourceMappingURL=configPick.js.map
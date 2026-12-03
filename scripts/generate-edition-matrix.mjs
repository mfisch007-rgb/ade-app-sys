import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildEditionCapabilityMatrix,
  renderEditionCapabilityMatrixMarkdown
} from "../src/commerce/EditionCapabilityMatrix.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const matrix = buildEditionCapabilityMatrix();
const jsonPath = path.join(root, "ADE_EDITION_CAPABILITY_MATRIX.json");
const mdPath = path.join(root, "ADE_EDITION_CAPABILITY_MATRIX.md");

fs.writeFileSync(jsonPath, `${JSON.stringify(matrix, null, 2)}\n`);
fs.writeFileSync(mdPath, `${renderEditionCapabilityMatrixMarkdown(matrix)}\n`);

console.log(JSON.stringify({
  success: true,
  json: path.relative(root, jsonPath),
  markdown: path.relative(root, mdPath),
  generatedAt: matrix.generatedAt
}, null, 2));

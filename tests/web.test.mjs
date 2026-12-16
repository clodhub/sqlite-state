import test from "node:test";
import assert from "node:assert/strict";
import {createTransactionalState} from "../implementation/server/index.mjs";
test("exports the state factory",()=>assert.equal(typeof createTransactionalState,"function"));

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isAllowedLicenseIdentifier,
  legacyLicenseIdentifier,
  isReviewedLegacyLicense,
  isReviewedProductionMplLicense,
} from "../license-identifiers.mjs";
import overrides from "../../third-party/npm-overrides.json" with { type: "json" };

test("标准开放字体许可属于允许分类", () => {
  assert.equal(isAllowedLicenseIdentifier("OFL-1.1"), true);
  assert.equal(isAllowedLicenseIdentifier("AGPL-3.0"), false);
});

test("缺失的历史许可标识仅补齐已核验的精确版本", () => {
  assert.equal(legacyLicenseIdentifier({ name: "buffers", version: "0.1.1" }), "MIT/X11");
  assert.equal(legacyLicenseIdentifier({ name: "buffers", version: "0.1.2" }), undefined);
  assert.equal(legacyLicenseIdentifier({ name: "unrelated", version: "0.1.1" }), undefined);
});

test("旧标识复核不能放行其他版本、其他包或已变化的许可", () => {
  for (const [name, version] of [
    ["buffers", "0.1.1"],
    ["chainsaw", "0.1.0"],
  ]) {
    assert.equal(isReviewedLegacyLicense({ name, version, license: "MIT/X11" }), true);
    assert.equal(isReviewedLegacyLicense({ name, version, license: "AGPL-3.0" }), false);
    assert.equal(isReviewedLegacyLicense({ name, version: "9.9.9", license: "MIT/X11" }), false);
  }
  assert.equal(
    isReviewedLegacyLicense({ name: "unknown", version: "0.1.0", license: "MIT/X11" }),
    false,
  );
});

test("生产 MPL 复核只接受匹配的已登记版本、表达式及源码材料", () => {
  for (const pkg of [
    { name: "@trycua/cua-driver-win32-x64-msvc", version: "0.73.0", license: "MIT AND MPL-2.0" },
    { name: "@ubjs/core", version: "0.31.0-3", license: "MPL-2.0" },
  ]) {
    const record = overrides.find((item) => item.package === `${pkg.name}@${pkg.version}`);
    assert.equal(isReviewedProductionMplLicense(pkg, record), true);
    assert.equal(isReviewedProductionMplLicense({ ...pkg, version: "999.0.0" }, record), false);
    assert.equal(
      isReviewedProductionMplLicense({ ...pkg, license: "MPL-2.0 AND GPL-3.0" }, record),
      false,
    );
    assert.equal(isReviewedProductionMplLicense(pkg, undefined), false);
    assert.equal(
      isReviewedProductionMplLicense(pkg, {
        ...record,
        reviewEvidence: { ...record.reviewEvidence, correspondingSources: [] },
      }),
      false,
    );
  }
});

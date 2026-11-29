// Cucumber.js profiles. Run one with: npx cucumber-js --profile <name>
//
// Tags used in the feature files:
//   @smoke   connectivity checks for every API version (F000)
//   @v4 @v5  CRUD scenarios for one API version (on the Examples rows)
//   @crud    CRUD and lifecycle per resource (one feature per resource)
//   @cross   cross-version interoperability
//   @compat  compatibility boundaries: one Rule per lossy matrix row
//   @e2e     end to end on the domain test data
//   @SkipTest  not run

const fs = require('fs');
const path = require('path');

// Cucumber does not create the folder for the JSON report
fs.mkdirSync(path.join(__dirname, 'reports'), { recursive: true });

const common = [
  '--require support/**/*.js',
  '--require features/step-definition/**/*.js',
  '--format progress',
  '--format json:reports/cucumber.json',
  '--publish-quiet'
].join(' ');

const withTags = (expression) => `${common} --tags "(${expression}) and not @SkipTest"`;

module.exports = {
  default: withTags('not @SkipTest'),
  all: withTags('not @SkipTest'),
  smoke: withTags('@smoke'),
  v4: withTags('@v4'),
  v5: withTags('@v5'),
  cross: withTags('@cross'),
  compat: withTags('@compat'),
  crud: withTags('@crud'),
  e2e: withTags('@e2e')
};

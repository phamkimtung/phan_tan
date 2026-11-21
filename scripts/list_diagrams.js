const fs = require('fs');
const content = fs.readFileSync('docs/so-do-du-an.drawio', 'utf8');
const regex = /<diagram\s+name="([^"]+)"/g;
let match;
while ((match = regex.exec(content)) !== null) {
  console.log(match[1]);
}

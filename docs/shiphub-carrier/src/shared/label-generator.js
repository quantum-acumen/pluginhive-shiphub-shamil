// shared/label-generator.js
const escapeXml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&apos;",
    })[char],
  );

export function makeLabel({
  tracking,
  from,
  to,
  weight,
  carrier,
  service,
}) {
  // Keep your existing SVG template here.
  // Use escapeXml() for every dynamic value inserted into the SVG.
}
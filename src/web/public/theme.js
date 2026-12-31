// Runs before the first paint, so that a dark page never flashes white. Our
// content rules allow no script inside the page, so it is a file of its own.
try {
  if (localStorage.getItem("theme") === "dark") document.documentElement.dataset.theme = "dark";
} catch {
  // This browser keeps nothing for us. Light is the standard, and it stays.
}

// Deliberately vulnerable examples. This file is never run.
app.get("/login", showForm);
app.post("/api/sign-in", signIn); // expect: login-without-limit
router.post("/orders", createOrder);
app.post("/reset-password", attemptThrottle, resetPassword);

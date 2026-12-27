# Deliberately vulnerable examples. This file is never run.
@app.route("/login", methods=["GET", "POST"])
def login():  # expect: python-login-without-limit
    return check(request.form)


@router.post("/token")
async def token(form):  # expect: python-login-without-limit
    return check(form)


@app.route("/login-help", methods=["GET"])
def help_page():
    return "help"


@app.post("/login")
@limiter.limit("5/minute")
def limited():
    return check(request.form)

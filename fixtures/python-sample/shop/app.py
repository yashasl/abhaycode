import hashlib
import sqlite3
import subprocess
from pathlib import Path

from flask import Flask, jsonify, render_template_string, request, send_file

app = Flask(__name__)
FILES = Path(__file__).parent / "files"


def database():
    return sqlite3.connect("shop.db")


@app.get("/products")
def products():
    name = request.args.get("name", "")
    rows = database().execute(f"SELECT id, name FROM products WHERE name = '{name}'").fetchall()
    return jsonify(rows)


@app.get("/products/<int:product_id>")
def product(product_id):
    row = database().execute("SELECT id, name FROM products WHERE id = ?", (product_id,)).fetchone()
    return jsonify(row)


@app.get("/files/<path:name>")
def download(name):
    return send_file(FILES / name)


@app.get("/lines")
def count_lines():
    command = "wc -l " + request.args["file"]
    return subprocess.run(command, shell=True, capture_output=True, text=True).stdout


@app.get("/hello")
def hello():
    return render_template_string("<p>Hello " + request.args.get("name", "") + "</p>")


@app.post("/users")
def create_user():
    password = request.form["password"]
    digest = hashlib.md5(password.encode()).hexdigest()
    database().execute("INSERT INTO users (email, password) VALUES (?, ?)", (request.form["email"], digest))
    return "", 201


if __name__ == "__main__":
    app.run(debug=True)

# Nothing in this file may be reported. This file is never run.
import ast
import hashlib
import io
import os
import pickle
import shlex
import string
import subprocess

import jwt
import requests
import yaml
from fastapi import Depends, FastAPI
from flask import render_template, render_template_string, request, send_file, send_from_directory
from sqlalchemy import select, text
from sqlalchemy.orm import Session
from werkzeug.utils import secure_filename

app = FastAPI()


@app.get("/items/{item_id}")
async def read_item(item_id: int, name: str, db: Session = Depends(get_db)):
    cursor.execute(f"SELECT * FROM items WHERE id = {item_id}")
    cursor.execute("SELECT * FROM items WHERE name = ?", (name,))
    db.execute(text("SELECT * FROM items WHERE name = :name"), {"name": name})
    db.execute(select(Item).where(Item.name == name))
    statement = select(Item).filter(Item.name == name)
    return db.execute(statement)


@flask_app.route("/orders/<int:order_id>")
def order(order_id):
    return send_file(f"orders/{order_id}.pdf")


def view():
    name = request.args["name"]
    User.objects.filter(name=name)
    subprocess.run(["ping", "-c", "1", name])
    subprocess.run("ping -c 1 " + shlex.quote(name), shell=True)
    subprocess.run("ls -l", shell=True)
    ast.literal_eval(name)
    limit = int(request.args["limit"])
    cursor.execute(f"SELECT * FROM items LIMIT {limit}")
    open(os.path.join("uploads", secure_filename(name)))
    send_from_directory("uploads", name)
    send_file(io.BytesIO(request.data), download_name="copy.bin")
    render_template_string("<p>{{ name }}</p>", name=name)
    render_template("page.html", name=name)
    string.Template(name)
    requests.get("https://api.example.com/search", params={"q": name}, timeout=5)


with open("model.pickle", "rb") as file:
    model = pickle.load(file)
yaml.safe_load(settings_file)
yaml.load(settings_file, Loader=yaml.SafeLoader)
hashlib.sha256(content)
hashlib.md5(content, usedforsecurity=False)
jwt.decode(token, key, algorithms=["HS256"], verify=False)
requests.get("https://internal.example.com", verify="company-ca.pem")
app.run(debug=False)

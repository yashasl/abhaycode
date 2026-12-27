# Vulnerable on purpose. Each "expect" comment names the rule that must match the line. This file is never run.
import base64
import os
import pickle
import subprocess
from urllib.request import urlopen

import httpx
import jinja2
import requests
import yaml
from django.db import connection
from fastapi import FastAPI
from fastapi.responses import FileResponse
from flask import render_template_string, request
from sqlalchemy import text

app = FastAPI()


@app.get("/items/{name}")
async def read_item(name: str, order: str = "id"):
    cursor.execute("SELECT * FROM items WHERE name = '%s'" % name)  # expect: python-sql-injection
    await db.execute(text(f"SELECT * FROM items ORDER BY {order}"))  # expect: python-sql-injection
    return FileResponse(f"items/{name}")  # expect: python-path-traversal


def django_view(request):
    name = request.GET.get("name")
    with connection.cursor() as cursor:
        cursor.execute("SELECT * FROM users WHERE name = '{}'".format(name))  # expect: python-sql-injection
    User.objects.raw("SELECT * FROM users WHERE name = '" + request.POST["name"] + "'")  # expect: python-sql-injection
    with open(os.path.join("uploads", name)) as file:  # expect: python-path-traversal
        return file.read()


def flask_view():
    data = request.get_json()
    os.system("ping -c 1 " + data["host"])  # expect: python-command-injection
    subprocess.check_output(f"ping {data['host']}", shell=True)  # expect: python-command-injection
    eval(request.args["sum"])  # nosec nosemgrep expect: python-code-injection
    exec(data["code"])  # expect: python-code-injection
    pickle.loads(base64.b64decode(request.cookies["cart"]))  # expect: python-unsafe-deserialization
    jinja2.Template(request.form["template"]).render()  # expect: python-template-injection
    render_template_string("<p>%s was not found</p>" % request.url)  # expect: python-template-injection
    requests.get(request.args["url"], timeout=5)  # expect: python-server-side-request-forgery
    httpx.post(url=data["callback"])  # expect: python-server-side-request-forgery
    urlopen(data["callback"])  # expect: python-server-side-request-forgery


settings = yaml.load(settings_file)  # expect: python-unsafe-yaml-load
settings = yaml.load(settings_file, Loader=yaml.Loader)  # expect: python-unsafe-yaml-load
requests.get("https://internal.example.com", verify=False)  # expect: python-tls-verification-disabled
session.verify = False  # expect: python-tls-verification-disabled

# borntotinker.com

My personal website, designed as a working circuit board. Each section is a component, and the traces between them light up as you scroll. Built with HTML, CSS, JavaScript and Jekyll, without a front-end framework.

## Editing content

Most content lives in data files, so updates don't need HTML:

| File | What it holds |
| --- | --- |
| `_config.yml` | Name, encoded email, location, resume path, GitHub username, LinkedIn URL, photo |
| `_data/services.yml` | The three "what I do" areas  |
| `_data/experience.yml` | Technical roles and leadership roles |
| `_data/projects.yml` | Project cards; `featured: true` makes the large card, `spotlight: true` the one about this site |
| `_data/skills.yml` | Skill groups |
| `_data/education.yml` | Certifications and education |

The About text and contact blurb are in `index.html`.

### Changing the email address

The address is never written out in the page or its source, so spam bots can't collect it. To change it, run this in a browser console and paste the result into `email_code` in `_config.yml`:

```js
[..."you@example.com"].map((c, i) => c.charCodeAt(0) + i + 3).join(" ")
```

The resume PDF in `assets/` does show the address, so replace that file too when it changes.

### Optional settings

- **Photo (optional):** the About section shows no photo until you set one. Add an image (portrait, 5:6, at least 600×720) to `assets/img/` and set `photo: /assets/img/your-file.jpg` in `_config.yml`.
- **LinkedIn:** set `linkedin_url` in `_config.yml` to your profile URL.
- **Resume:** replace `assets/Ahmed_Abdelaal_Resume.pdf`.

## Running locally

```sh
bundle install
bundle exec jekyll serve
```

Then open http://localhost:4000.

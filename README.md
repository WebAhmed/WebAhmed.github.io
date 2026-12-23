# webahmed.github.io

Personal site of Ahmed Abdelaal. A one-page Jekyll site served by GitHub Pages.

## Editing content

Most content lives in data files, so updates don't need HTML:

| File | What it holds |
| --- | --- |
| `_config.yml` | Name, email, location, resume path, GitHub username, LinkedIn URL, photo |
| `_data/services.yml` | The three "what I do" areas (also label the hero diagram) |
| `_data/experience.yml` | Technical roles and leadership roles |
| `_data/projects.yml` | Project cards; `featured: true` makes the large card |
| `_data/skills.yml` | Skill groups |
| `_data/education.yml` | Certifications and education |

The About text and contact blurb are in `index.html`.

### Placeholders to fill in

- **Photo (optional):** the About section shows no photo until you set one. Add an image (portrait, 5:6, at least 600×720) to `assets/img/` and set `photo: /assets/img/your-file.jpg` in `_config.yml`.
- **LinkedIn:** set `linkedin_url` in `_config.yml` to your profile URL.
- **Resume:** replace `assets/Ahmed_Abdelaal_Resume.pdf`.

## Running locally

```sh
bundle install
bundle exec jekyll serve
```

Then open http://localhost:4000.

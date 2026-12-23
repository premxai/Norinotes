# Resume parsing benchmark — heuristic

35 fixtures (34 parsed, 1 refused by extraction).

| metric                                        | value |
|-----------------------------------------------|------|
| roles gold / predicted / matched              | 114 / 114 / 114 |
| roles title p/r/f1                            | 0.991 / 0.991 / 0.991 |
| roles employer p/r/f1                         | 0.974 / 0.974 / 0.974 |
| roles start p/r/f1                            | 1.000 / 1.000 / 1.000 |
| roles end p/r/f1                              | 1.000 / 1.000 / 1.000 |
| education gold / predicted / matched          | 41 / 41 / 41 |
| education degree p/r/f1                       | 0.951 / 0.951 / 0.951 |
| education school p/r/f1                       | 0.976 / 0.976 / 0.976 |
| education start p/r/f1                        | 1.000 / 1.000 / 1.000 |
| education end p/r/f1                          | 1.000 / 1.000 / 1.000 |
| certifications gold / predicted / matched     | 35 / 37 / 35 |
| certifications title p/r/f1                   | 0.919 / 0.971 / 0.944 |
| certifications org p/r/f1                     | 1.000 / 1.000 / 1.000 |
| certifications start p/r/f1                   | 1.000 / 1.000 / 1.000 |
| certifications end p/r/f1                     | 1.000 / 1.000 / 1.000 |
| skills p / r / f1                             | 0.825 / 0.971 / 0.892 |
| dates exact p / r / f1                        | 1.000 / 1.000 / 1.000 |
| dates right-year-wrong-month                  | 0 |
| contact accuracy                              | 0.991 |
| entity field micro-F1                         | 0.988 |
| links: project fields p/r/f1                  | 1.000 / 1.000 / 1.000 |
| links: publications p/r/f1                    | 1.000 / 1.000 / 1.000 |
| links: results found whole p/r/f1             | 1.000 / 1.000 / 1.000 |
| links: result to its job or project p/r/f1    | 1.000 / 1.000 / 1.000 |
| links: skill to the work that names it p/r/f1 | 0.950 / 1.000 / 0.974 |
| entity points predicted vs gold               | 192 vs 190 |

## Per failure class

- **dates** (7 fixtures): fieldF1 0.983, skills f1 0.905, dates f1 1.000, contact 1.000, roles matched 30/30
- **concurrent** (6 fixtures): fieldF1 0.993, skills f1 0.893, dates f1 1.000, contact 1.000, roles matched 26/26
- **non-tech** (7 fixtures): fieldF1 0.995, skills f1 0.831, dates f1 1.000, contact 1.000, roles matched 24/24
- **education-vs-certs** (3 fixtures): fieldF1 0.989, skills f1 0.688, dates f1 1.000, contact 1.000, roles matched 10/10
- **skills-in-bullets** (3 fixtures): fieldF1 0.989, skills f1 0.519, dates f1 1.000, contact 1.000, roles matched 11/11
- **employer-confusion** (1 fixtures): fieldF1 1.000, skills f1 0.857, dates f1 1.000, contact 1.000, roles matched 4/4
- **contact** (1 fixtures): fieldF1 1.000, skills f1 0.923, dates f1 1.000, contact 1.000, roles matched 3/3
- **structure** (7 fixtures): fieldF1 1.000, skills f1 0.957, dates f1 1.000, contact 0.957, roles matched 18/18
- **layout** (8 fixtures): fieldF1 0.984, skills f1 0.922, dates f1 1.000, contact 1.000, roles matched 24/24
- **noise** (2 fixtures): fieldF1 0.990, skills f1 0.828, dates f1 1.000, contact 1.000, roles matched 7/7
- **extraction** (2 fixtures): fieldF1 1.000, skills f1 1.000, dates f1 1.000, contact 1.000, roles matched 3/3
- **links** (6 fixtures): fieldF1 1.000, skills f1 0.980, dates f1 1.000, contact 0.950, roles matched 13/13

## Per fixture

| fixture | tags | roles | edu | certs | skills p/r | start p/r | end p/r | contact | err |
|---|---|---|---|---|---|---|---|---|---|
| 01-senior-ic-multipage | dates,concurrent | 4/4 | 1/1 | 2/2 | 0.72/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 02-new-grad | dates | 3/3 | 1/1 | 0/0 | 0.75/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 03-career-changer | dates,non-tech | 3/3 | 2/2 | 1/1 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 04-contractor-gigs | concurrent,dates | 7/7 | 1/1 | 0/0 | 0.92/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 05-nurse-clinical | non-tech,education-vs-certs,skills-in-bullets | 3/3 | 2/2 | 5/5 | 0.00/0.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 06-finance-analyst | non-tech,education-vs-certs | 4/4 | 1/1 | 2/2 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 07-teacher-education | non-tech | 3/3 | 2/2 | 2/2 | 0.86/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 08-season-dates | dates | 4/4 | 1/1 | 1/1 | 0.78/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 09-overlapping-concurrent | concurrent | 5/5 | 1/1 | 0/0 | 0.89/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 10-employer-product-names | employer-confusion | 4/4 | 1/1 | 3/3 | 0.75/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 11-bullets-only-skills | skills-in-bullets | 3/3 | 1/1 | 1/1 | 0.67/0.67 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 12-education-vs-certs | education-vs-certs | 3/3 | 1/1 | 2/2 | 0.63/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 13-contact-variants | contact | 3/3 | 1/1 | 2/2 | 0.86/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 14-academic-cv | structure | 3/3 | 3/3 | 0/0 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 15-no-sections | structure,non-tech | 3/3 | 0/0 | 2/2 | 0.00/- | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 16-weird-dates | dates,skills-in-bullets | 5/5 | 1/1 | 1/1 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 17-retail-operations | non-tech | 4/4 | 1/1 | 2/2 | 0.71/0.83 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 18-restaurant-management | non-tech,dates | 4/4 | 1/1 | 2/2 | 1.00/0.80 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 19-markdown-resume | structure | 3/3 | 2/2 | 0/0 | 0.90/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 20-dense-one-paragraph | structure | 4/4 | 1/1 | 1/1 | 0.80/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 21-promotions-same-employer | concurrent | 3/3 | 1/1 | 2/2 | 0.67/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 22-public-policy | - | 4/4 | 2/2 | 0/0 | 0.83/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 23-twocolumn | layout | 3/3 | 1/1 | 0/0 | 0.86/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 24-headers-footers | layout,noise | 3/3 | 1/1 | 2/2 | 0.63/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 25-poor-text-layer | extraction,layout | 3/3 | 1/1 | 0/0 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 26-scanned | extraction | 0/0 | 0/0 | 0/0 | -/- | -/- | -/- | 10/10 | yes |
| 27-multipage-senior | layout,noise,concurrent | 4/4 | 2/2 | 1/1 | 0.78/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 28-classic-docx | layout | 3/3 | 1/1 | 0/0 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 29-layout-table-docx | layout | 3/3 | 1/1 | 1/1 | 0.78/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 30-hanging-bullets | layout,links | 3/3 | 2/2 | 0/0 | 0.89/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 31-messy-projects | structure,links | 1/1 | 1/1 | 0/0 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 9/10 | - |
| 32-publication-list | structure,links | 2/2 | 1/1 | 0/0 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 9/10 | - |
| 33-tangled-links | concurrent,links | 3/3 | 0/0 | 0/0 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |
| 34-stack-lines | structure,links | 2/2 | 1/1 | 0/0 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 9/10 | - |
| 35-dash-bullets | layout,links | 2/2 | 1/1 | 0/0 | 1.00/1.00 | 1.00/1.00 | 1.00/1.00 | 10/10 | - |

Contact fields missed (field: fixtures): {"fullName":1}

Contact false positives (field: fixtures): {"github":2}

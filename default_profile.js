// ApplyPilot — built-in default profile for Joshua.
// Loaded before content.js (manifest) and importScripts'd by background.js.
// Values come from the master profile in job-application-packets/ACCOUNTS.md
// and the MiniSimplify profile in minisimplify.js. The popup's saved profile
// always wins over these defaults if you ever edit it there.
(function () {
  const p = {
    // identity & contact
    fullName: 'Joshua Rice',
    firstName: 'Joshua',
    lastName: 'Rice',
    email: 'joshrice171723@gmail.com',
    phone: '(940) 277-8818',

    // location (no street number on file — city/state/zip only)
    address: 'Ardmore, OK 73401',
    city: 'Ardmore',
    state: 'Oklahoma',
    stateAbbr: 'OK',
    zip: '73401',
    country: 'United States',
    countryAbbr: 'US',

    // links (website stays empty — never invent a URL)
    linkedin: 'https://www.linkedin.com/in/josh-rice-70b7b2215',
    website: '',

    // essay-style answers
    whyWorkHere:
      'This role lines up directly with what I do best: hands-on engineering work ' +
      'at the intersection of AI and real business problems. I have spent the past ' +
      'several years building practical AI systems and automations end to end, and ' +
      'I am looking for a team where that work ships to customers instead of sitting ' +
      'in a demo.',
    coverLetter:
      'Dear Hiring Team,\n\n' +
      'I am applying for this role because it matches how I work: close to the ' +
      'customer, close to the code. Over five years of software experience plus ' +
      'recent independent AI systems work has meant owning problems end to end - ' +
      'designing solutions, building them, and keeping them running in production.\n\n' +
      'I would welcome the chance to bring that same ownership to your team.\n\n' +
      'Sincerely,\nJoshua Rice',
    additionalInfo:
      'Willing to relocate: Yes. Open to remote: Yes. Salary expectation: $120,000.',
    summary:
      'Software engineer with 5 years of experience (full-time 2018-2022, ' +
      'independent AI systems and automation work 2025-present). Specialized in ' +
      'practical, working AI tooling rather than slideware.',

    // extras used by newer rules
    salary: '$120,000',
    location: 'Ardmore, OK (open to remote/relocation)',

    // yes/no screening answers (source: job-application-packets/ACCOUNTS.md).
    // The autofill engine ONLY clicks a yes/no radio when its question maps to
    // one of these stored answers; anything else is left for manual review.
    workAuth: true,            // US citizen, authorized without sponsorship
    requiresSponsorship: false,
    veteran: false,
    relocate: true,
    over18: true
  };

  self.APPLYPILOT_DEFAULT_PROFILE = p;
})();

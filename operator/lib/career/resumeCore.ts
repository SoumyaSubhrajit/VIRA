import type { JobTrack } from './jobRadar';

export interface ResumeExperienceBlock {
  role: string;
  company: string;
  period: string;
  location: string;
  bullets: string[];
}

export interface VerifiedResumeProfile {
  fullName: string;
  location: string;
  phone: string;
  email: string;
  portfolio: string;
  linkedin: string;
  github: string;
  education: {
    degree: string;
    institution: string;
    period: string;
  };
  certificationsAndLeadership: string[];
  experiences: ResumeExperienceBlock[];
  verifiedSkills: string[];
}

export interface TrackTemplate {
  track: JobTrack;
  headline: string;
  summary: string;
  skillCategories: Array<{ label: string; items: string[] }>;
  leadBulletOrder: number[];
  assocBulletOrder: number[];
}

/**
 * Verified canonical resume data parsed from Sbag_Resume.pdf.
 * Tailoring modules may reword and reorder within these facts,
 * but never invent employers, degrees, dates, or fake metrics.
 */
export const VERIFIED_RESUME: VerifiedResumeProfile = {
  fullName: 'SOUMYA SUBHRAJIT BAG',
  location: 'Bengaluru, Karnataka, India',
  phone: '+91 7008210471',
  email: 'soumyasubhrajit@gmail.com',
  portfolio: 'soumyasubhrajit.netlify.app',
  linkedin: 'linkedin.com/in/soumyasubhrajitbag',
  github: 'github.com/SoumyaSubhrajit',
  education: {
    degree: 'Bachelor of Technology in Electrical and Electronics Engineering',
    institution: 'Dhaneswar Rath Institute of Engineering and Management Studies, Cuttack, Odisha',
    period: '2017 - 2021',
  },
  certificationsAndLeadership: [
    'Java Full Stack Development Certification: JSpiders (2022) - Mentored 1,000+ students in Java, SQL, and core web concepts.',
    'Open-Source Contributor: Active contributor to FreeCodeCamp, Strapi, and EddieHub repositories (2022-2023).',
    'Freelance MERN Developer: Delivered custom full-stack web applications for global enterprise clients via Upwork & Fiverr (2020-2022).',
  ],
  experiences: [
    {
      role: 'Software Developer',
      company: 'Advance Tech',
      period: 'Jul 2026 - Present',
      location: 'Bengaluru, India',
      bullets: [
        'Sole Full-Stack Lead: Own end-to-end architecture, database schema, and UI/UX implementation for an enterprise agentic web platform, unifying fragmented billing, claims, and policy forms data into a real-time, AI-assisted dashboard.',
        'AI Decision-Logic Layer: Design and deploy resilient backend microservices and REST APIs integrating GPT-based agentic decision logic to deliver automated, data-driven operational insights.',
        'Performance Optimization: Implement advanced MongoDB indexing and high-throughput Redis caching strategies, maintaining sub-second query responsiveness across high-volume dataset aggregations.',
        'Scalable Architecture: Enforce strict service boundaries and scalable design patterns, enabling the platform to seamlessly extend into additional business domains and enterprise integrations.',
      ],
    },
    {
      role: 'Associate Software Developer',
      company: 'Advance Tech',
      period: 'Aug 2024 - Jul 2026',
      location: 'Bengaluru, India',
      bullets: [
        'GPT-Integrated Automation: Embedded prompt-driven decision workflows into core application layers using Python and .NET Core, eliminating manual judgment calls and streamlining business intake.',
        'Python CAD/ISO Diff Automation: Engineered an automated Python utility that diffs incoming CAD/ISO specification files against historical versions, cutting manual verification workload by ~80%.',
        'JIRA Workflow Automation: Developed custom REST API scripts to automate QA/BA ticket creation and metadata extraction, completely eliminating manual ticket entry and standardizing request intake.',
        'CI/CD Test Framework: Architected a reusable Playwright, JavaScript, and Cucumber (BDD) test automation framework using the Page Object Model; integrated into CI/CD pipelines to slash regression turnaround times and eliminate flaky test executions.',
        'Backend Services: Contributed to scalable C# / ASP.NET Core API integrations supporting enterprise insurance application workflows.',
      ],
    },
    {
      role: 'Technology Intern',
      company: 'Advance Tech',
      period: 'May 2024 - Aug 2024',
      location: 'Bengaluru, India',
      bullets: [
        'Developed backend features using .NET Core (C#) for core insurance modules covering underwriting, policy lifecycle, and billing workflows.',
        'Authored custom data migration and mapping scripts for Duck Creek policy structures while gaining working exposure to Guidewire platform architecture.',
        'Conducted unit testing, API validation, and debugging under senior developer guidance to ensure high-quality production releases.',
      ],
    },
  ],
  verifiedSkills: [
    'C#',
    '.NET Core',
    'ASP.NET Core',
    'Python',
    'JavaScript',
    'React.js',
    'Node.js',
    'Express.js',
    'Java',
    'RESTful APIs',
    'Microservices',
    'MongoDB',
    'MySQL',
    'Redis',
    'SQL',
    'Playwright',
    'Selenium',
    'Cucumber',
    'BDD',
    'Page Object Model',
    'CI/CD',
    'Git',
    'Docker',
    'JIRA',
    'OpenAI GPT',
    'LLM Integration',
    'Agentic Workflows',
    'RAG Architecture',
    'Guidewire',
    'Duck Creek',
  ],
};

export const TRACK_TEMPLATES: Record<JobTrack, TrackTemplate> = {
  dotnet_fullstack: {
    track: 'dotnet_fullstack',
    headline: 'Full-Stack .NET & AI Systems Engineer | C#, ASP.NET Core, React, Node.js, Python',
    summary:
      'Full-Stack & Backend Engineer with 2+ years of production experience delivering C# / ASP.NET Core APIs, React dashboards, and scalable microservices. Led end-to-end architecture, MongoDB/Redis performance optimization, and LLM-driven workflow automation that cut manual verification workloads by ~80% across enterprise insurance systems (Guidewire, Duck Creek).',
    skillCategories: [
      { label: 'Backend & Full-Stack', items: ['C#', 'ASP.NET Core', '.NET Core', 'React.js', 'Node.js', 'Express.js', 'JavaScript (ES6+)', 'Python', 'RESTful APIs', 'Microservices'] },
      { label: 'Data & Performance', items: ['MongoDB', 'MySQL', 'Redis Caching', 'Database Schema Design', 'API Design', 'SOA'] },
      { label: 'AI & Automation', items: ['LLM Integration (OpenAI GPT)', 'Agentic Workflows', 'Playwright', 'Selenium', 'CI/CD', 'Docker', 'Git'] },
      { label: 'Domain Expertise', items: ['Insurance Tech (Guidewire, Duck Creek)', 'Policy Lifecycle', 'Claims & Billing Integration'] },
    ],
    leadBulletOrder: [0, 2, 3, 1],
    assocBulletOrder: [4, 0, 1, 3, 2],
  },
  automation_sdet: {
    track: 'automation_sdet',
    headline: 'SDET & Automation Engineer | Playwright, Selenium, C#/.NET, Python, CI/CD',
    summary:
      'Automation & Full-Stack Engineer with 2+ years of production experience architecting Playwright, Selenium, and Cucumber (BDD) frameworks using Page Object Model in CI/CD pipelines. Engineered REST API & Python diff utilities cutting manual QA verification by ~80%, backed by hands-on C# / ASP.NET Core and React engineering.',
    skillCategories: [
      { label: 'Test & Workflow Automation', items: ['Playwright', 'Selenium', 'Cucumber (BDD)', 'Page Object Model (POM)', 'CI/CD Pipelines', 'JIRA REST Automation', 'Docker', 'Git'] },
      { label: 'Languages & APIs', items: ['JavaScript (ES6+)', 'Python', 'C#', '.NET Core', 'ASP.NET Core', 'Java', 'RESTful APIs', 'Node.js', 'React.js'] },
      { label: 'AI & Data Validation', items: ['LLM Decision Workflows', 'MongoDB', 'MySQL', 'Redis', 'Data Migration Validation'] },
      { label: 'Domain Expertise', items: ['Enterprise QA', 'Insurance Tech (Guidewire, Duck Creek)', 'Underwriting & Claims Workflows'] },
    ],
    leadBulletOrder: [2, 1, 0, 3],
    assocBulletOrder: [3, 1, 2, 0, 4],
  },
  backend_ai: {
    track: 'backend_ai',
    headline: 'AI Automation & Backend Engineer | Agentic Systems, Python, Node.js, .NET Core',
    summary:
      'AI Automation & Full-Stack Engineer with 2+ years of experience building agentic web platforms, GPT-driven decision microservices, and high-throughput REST APIs in Python, Node.js, React, and .NET Core. Reduced manual review workloads by ~80% via automated diffing, Redis caching, and prompt-driven workflows.',
    skillCategories: [
      { label: 'AI & Agentic Systems', items: ['LLM Integration (OpenAI GPT)', 'Agentic Workflow Design', 'Prompt-Driven Decision Logic', 'RAG Architecture', 'Contextual Agents'] },
      { label: 'Backend & Full-Stack', items: ['Python', 'Node.js', 'Express.js', 'React.js', 'JavaScript (ES6+)', 'C#', 'ASP.NET Core', 'RESTful APIs', 'Microservices'] },
      { label: 'Data & Infrastructure', items: ['MongoDB Indexing', 'Redis Caching', 'MySQL', 'Docker', 'CI/CD Pipelines', 'Playwright', 'Git'] },
      { label: 'Domain Expertise', items: ['Insurance Tech (Guidewire, Duck Creek)', 'Policy & Claims Automation'] },
    ],
    leadBulletOrder: [1, 0, 2, 3],
    assocBulletOrder: [0, 1, 2, 4, 3],
  },
};

export function renderCanonicalResumeText(profile: VerifiedResumeProfile = VERIFIED_RESUME): string {
  const lines: string[] = [
    profile.fullName,
    'AI Automation Engineer | Agentic Systems & Full-Stack Development',
    `${profile.location} | ${profile.phone} | ${profile.email} | ${profile.github} | ${profile.linkedin}`,
    '',
    'PROFESSIONAL SUMMARY',
    TRACK_TEMPLATES.backend_ai.summary,
    '',
    'TECHNICAL SKILLS',
    profile.verifiedSkills.join(', '),
    '',
    'PROFESSIONAL EXPERIENCE',
  ];
  for (const exp of profile.experiences) {
    lines.push(`${exp.role} | ${exp.company} (${exp.period})`);
    for (const b of exp.bullets) {
      lines.push(`- ${b}`);
    }
  }
  lines.push('');
  lines.push('EDUCATION');
  lines.push(`${profile.education.degree} - ${profile.education.institution} (${profile.education.period})`);
  lines.push('');
  lines.push('CERTIFICATIONS & TECHNICAL LEADERSHIP');
  for (const c of profile.certificationsAndLeadership) {
    lines.push(`- ${c}`);
  }
  return lines.join('\n');
}

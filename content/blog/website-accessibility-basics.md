---
title: "Website Accessibility Basics Every Business Should Know"
description: "Simple accessibility improvements that make your website usable for more people and often improve SEO: contrast, alt text, headings, keyboard and forms."
date: 2027-09-26
category: "Web Development"
author: "Shudhanshu Jha"
tags: ["website accessibility", "web accessibility checklist", "wcag basics", "accessible design"]
faqs:
  - q: 'What is web accessibility?'
    a: 'Designing and building websites so people with disabilities, including visual, hearing, motor and cognitive impairments, can use them.'
  - q: 'Does accessibility help SEO?'
    a: 'Many accessibility practices, such as descriptive alt text, proper headings and clear link text, also help search engines understand your pages.'
  - q: 'How do I check my site''s accessibility?'
    a: 'Run Lighthouse''s accessibility audit in Chrome, try navigating with only a keyboard, and test with a screen reader.'
---

Millions of people use the web with a disability: low vision, colour blindness, hearing loss, motor impairments, dyslexia or cognitive differences. Many more face temporary or situational limits: a broken arm, bright sunlight on a phone screen, a noisy train, slow internet or simply getting older. **Website accessibility** means designing so that everyone can perceive, understand, navigate and use your site. It's good for people, good for business and increasingly expected.

This guide covers the basics every business should know, without jargon.

## Why accessibility matters

- **More customers.** An inaccessible site excludes people who want to buy from you.
- **Better usability for everyone.** Clear text, good contrast, captions and simple navigation help all users.
- **Search visibility.** Many accessibility practices, such as headings, alt text and clear structure, also help search engines understand your content.
- **Legal and procurement expectations.** Accessibility is legally required in some countries and sectors, and many larger clients, especially international and government buyers, expect it. In India, the Rights of Persons with Disabilities Act, 2016 sets accessibility obligations in several areas, and government websites follow specific guidelines.
- **Brand reputation.** Inclusive design reflects well on your business.

## The standard: WCAG

The Web Content Accessibility Guidelines (WCAG), published by the W3C, are the most widely used standard. They're organised around four principles. Content should be:

1. **Perceivable**: people can see or hear it, or access it another way.
2. **Operable**: people can use it with a keyboard, touch or assistive technology.
3. **Understandable**: content and interactions are clear and predictable.
4. **Robust**: it works with different browsers and assistive technologies.

Most organisations aim for WCAG level AA as a practical target.

## The basics checklist

### Text and colour

- [ ] **Sufficient contrast** between text and background. WCAG AA requires a contrast ratio of at least 4.5:1 for normal text and 3:1 for large text.
- [ ] **Readable font sizes**, especially on mobile.
- [ ] **Don't rely on colour alone.** Use text or icons as well as colour for errors, required fields and status.
- [ ] **Text can be resized** without breaking the layout.

### Images and media

- [ ] **Alt text** on meaningful images, describing what matters about the image. Decorative images should have empty alt text so screen readers skip them.
- [ ] **Captions** on videos with speech.
- [ ] **Transcripts** for audio content, where possible.
- [ ] **No auto-playing audio.**
- [ ] **Avoid flashing content** that could trigger seizures.

### Structure

- [ ] **One H1 per page**, with logical H2 and H3 headings.
- [ ] **Meaningful link text**: "Download the price list", not "click here".
- [ ] **Consistent navigation** across pages.
- [ ] **Language set** for the page, and for sections in other languages.

### Keyboard and interaction

- [ ] **Everything works with a keyboard**: menus, forms, buttons, pop-ups and sliders.
- [ ] **Visible focus states** so keyboard users can see where they are.
- [ ] **Logical tab order.**
- [ ] **Large enough touch targets** on mobile.
- [ ] **Pop-ups and modals** can be closed easily, including with the Escape key.

### Forms

- [ ] **Visible labels** for every field, not just placeholders.
- [ ] **Clear instructions and error messages** that explain how to fix problems. See [UX writing and microcopy](/blog/ux-writing-microcopy).
- [ ] **No time limits**, or the option to extend them.
- [ ] **CAPTCHAs avoided** or accessible alternatives provided.

See [contact form best practices](/blog/contact-form-best-practices).

## Quick ways to check your site

1. **Tab through your homepage** using only the keyboard. Can you reach and use everything? Can you see where you are?
2. **Zoom to 200%.** Does the layout still work?
3. **Check contrast** with a free contrast checker.
4. **Run an automated checker**, such as Lighthouse in Chrome's developer tools, for common issues.
5. **Try a screen reader**: VoiceOver on Mac and iPhone, TalkBack on Android or NVDA on Windows, on a key page.
6. **Watch someone use the site**, ideally including people with disabilities.

Automated tools catch only a portion of issues, so combine them with manual checks.

## Common problems

| Problem | Who it affects | Fix |
|---|---|---|
| Low-contrast grey text | Low vision, bright sunlight | Darker text or lighter background |
| Images without alt text | Screen reader users | Add descriptive alt text |
| Menus that only open on hover | Keyboard and touch users | Make them work on click and keyboard |
| Videos without captions | Deaf and hard-of-hearing users, people on mute | Add captions |
| Placeholder-only form fields | Screen reader users, people with memory difficulties | Add visible labels |
| Tiny tap targets | Motor impairments, everyone on mobile | Larger buttons and spacing |

## Accessibility in your process

Accessibility is easiest and cheapest when built in from the start:

- Choose brand colours that meet contrast needs. See [choosing brand colours](/blog/choosing-brand-colours).
- Include accessibility in your [design system](/blog/design-system-for-startups) components.
- Check wireframes and mockups for structure and contrast.
- Test during development, not just before launch.
- Train content editors to add alt text and headings correctly.

## Common mistakes

- Treating accessibility as a one-time checklist
- Relying only on automated tools
- "Accessibility overlay" widgets as a substitute for fixing the site
- Beautiful but low-contrast colour palettes
- Ignoring PDFs and documents

## How we can help

We design and build websites with accessibility in mind from the first wireframe through our [website design](/website-design-agency) and [UI/UX design](/ui-ux-design-agency) services, and can audit existing sites. [Ask us for an accessibility review](/contact-us). For a broader usability check, see our [UX audit checklist](/blog/ux-audit-checklist).

## Sources & further reading

- [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/) — the W3C standard.

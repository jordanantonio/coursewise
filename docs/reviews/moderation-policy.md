# Student Reviews Moderation Policy

> **Status:** Draft for maintainer and legal review. Live student review submissions remain disabled until this policy and the [legal and privacy review](legal-privacy-review.md) are signed off.

## Purpose

Coursewise student reviews help students compare course offerings—structure, clarity, workload, and assessments—based on recent experiences from verified students. Reviews are advisory and reflect individual student perspectives, not official university evaluations.

## Core principles

1. **Verified students only.** Submissions require institutional verification (for example, a verified `@ualberta.ca` email address for the University of Alberta integration) and are limited to one review per student per course, instructor, and term.
2. **Reviewer names stay hidden.** Reviewer identities are never displayed publicly or stored in published review files.
3. **Ratings first.** Structured ratings (`overall`, `clarity`, `workload`, `assessment` on a 1–5 scale) carry the primary signal; written comments are optional.
4. **Pre-moderation for comments.** Every written comment starts in a `pending` queue and is reviewed by a human moderator before it can be published.

## What is allowed

Constructive, course-focused feedback about:

- Lecture organization, clarity of explanations, and pacing.
- Weekly workload, lab/assignment time commitment, and reading volume.
- How clearly assessments (exams, labs, projects, rubrics) aligned with course material.
- Practical tips for preparing for the course (for example, which prerequisite concepts mattered most).

## What is not allowed

Moderators reject any comment that contains:

- **Harassment, hate speech, or personal attacks** targeting an instructor, TA, staff member, or student—including comments about appearance, accent, identity, personal life, or mental/physical health.
- **Unverified factual accusations or defamation**, such as allegations of criminal conduct, academic misconduct, or institutional wrongdoing that belong in formal university channels.
- **Personal or identifying information (doxxing)** about any individual (private email addresses, phone numbers, home addresses, student names, or IDs).
- **Academic integrity violations**, including sharing exam questions, offering or soliciting paid coursework, or linking to unauthorized answer banks.
- **Spam, off-topic remarks, or low-signal profanity** unrelated to taking the course.
- **Self-identifying details** that could expose the student's own identity when anonymity is required.

## Moderation workflow

1. **Queue:** Submitted comments enter a private moderation queue with status `pending`. Moderators see only the course code, instructor, term, ratings, and comment text—never the submitter's email or identity.
2. **Decision:** A moderator sets the comment to `approved` or `rejected` and records a reason code for rejections (for example, `personal-attack`, `pii`, `defamation`, `off-topic`, `integrity`).
3. **No rewriting:** Moderators do not rewrite a student's opinion. If a comment breaks a rule, it is rejected rather than edited, though a student may keep their structured ratings or submit a revised comment that follows the policy.
4. **Consistency:** Moderators apply the same standards to positive and negative feedback. Critical feedback about workload, unclear rubrics, or disorganized lectures is allowed when stated respectfully and factually.

## Reporting and 48-hour takedown

Anyone—including students, instructors, and university staff—can report a published review that violates this policy or contains an error (such as the wrong instructor or term):

1. Reports are acknowledged and triaged by maintainers.
2. Content that contains personal information, harassment, or credible defamation concerns is unpublished within **48 hours** (matching [ADR-0003](../adr/0003-data-policy.md)).
3. The moderation log records the removal date and reason code without retaining reporter personal information longer than needed to handle the request.

## Conflict of interest

Moderators must recuse themselves from moderating reviews for any course they are currently teaching, TAing, or directly involved in administering.

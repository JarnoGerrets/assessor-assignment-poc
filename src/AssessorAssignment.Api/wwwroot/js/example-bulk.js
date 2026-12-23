// Additional demo facts, separate from the canonical HTTP scenarios.
export function bulkExample({ assessments, domains }) {
  const domainId = assessments.find(assessment => assessment.code === 'HTTP-SYS')?.domainId;
  if (!domains.some(domain => domain.domainId === domainId)) return null;
  const id = number => `fb000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
  const assessment = { assessmentId: id(1), code: 'DEMO-BULK', name: 'Deelnemersverdeling', domainId };
  const session = { sessionId: id(2), assessmentId: assessment.assessmentId, type: 'scheduled', status: 'scheduled',
    startsAt: '2027-02-01T09:00:00Z', deadline: null };
  const assessors = [
    ['Amina', 'van den Berg'],
    ['Bo', 'Meijer'],
    ['Charlie', 'El Amrani'],
    ['Daniël', 'Scholten van der Voort en Van Langen'],
  ].map(([firstName, lastName], index) => ({
    assessorId: id(10 + index), employeeNumber: `DEMO-EMP-${index + 1}`, firstName, lastName, isCertified: true,
  }));
  const firstNames = ['Jules', 'Noor', 'Ravi', 'Mila', 'Robin', 'Sam'];
  const lastNames = ['Bakker', 'De Vries', 'Singh', 'Bos', 'van den Heuvel-Schoenmakers', 'De Jong'];
  const students = Array.from({ length: 31 }, (_, index) => ({
    studentId: id(100 + index), studentNumber: `DEMO-${String(index + 1).padStart(3, '0')}`,
    firstName: firstNames[index % firstNames.length], lastName: lastNames[Math.floor(index / firstNames.length)],
  }));
  const participations = students.map((student, index) => ({
    participationId: id(200 + index), studentId: student.studentId, sessionId: session.sessionId,
    status: index === 30 ? 'withdrawn' : 'enrolled', isResit: false,
  }));
  const qualifications = assessors.map(({ assessorId }) => ({ assessorId, assessmentId: assessment.assessmentId, isQualified: true }));
  const seeded = participations.slice(0, 5).map((row, index) => ({
    participationId: row.participationId, assessorId: assessors[index < 4 ? 0 : 1].assessorId, expectedRevision: 0,
  }));
  return { assessment, session, assessors, students, participations, qualifications, seeded };
}

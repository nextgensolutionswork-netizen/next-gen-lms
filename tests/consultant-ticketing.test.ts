import { describe, expect, it } from 'vitest';
import { hasPermission } from '@/lib/auth/rbac';
import {
  canActorAccessTicket,
  computeTicketSummary,
  extractModuleLabel,
  isTicketUnreadForConsultant,
} from '@/lib/services/ticketing-service';
import type { StudentDoubt, UserProfile } from '@/types';

const makeUser = (overrides: Partial<UserProfile>): UserProfile => ({
  id: 'usr-1',
  email: 'consultant@example.com',
  full_name: 'Consultant One',
  role: 'consultant',
  is_active: true,
  tenant_id: 'default',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  ...overrides,
});

const makeTicket = (overrides: Partial<StudentDoubt>): StudentDoubt => ({
  id: 'tkt-1',
  ticket_number: 'DBT-2026-001',
  student_id: 'stu-1',
  student_name: 'Student A',
  admission_number: 'ADM-001',
  course_id: 'crs-1',
  course_name: 'SAP FICO',
  title: 'Posting key issue',
  description: 'Unable to post document in FB50',
  category: 'SAP Configuration',
  priority: 'Medium',
  status: 'Open',
  messages: [],
  created_at: '2026-12-16T08:00:00Z',
  updated_at: '2026-12-16T08:00:00Z',
  ...overrides,
});

describe('Consultant Ticketing RBAC & Service Helpers', () => {
  it('grants consultant ticketing permissions without delete', () => {
    const consultant = makeUser({ role: 'consultant' });
    expect(hasPermission(consultant, 'doubts:read')).toBe(true);
    expect(hasPermission(consultant, 'doubts:write')).toBe(true);
    expect(hasPermission(consultant, 'doubts:resolve')).toBe(true);
    expect(hasPermission(consultant, 'support:reply')).toBe(true);
  });

  it('enforces consultant student isolation on ticket access', () => {
    const consultant = makeUser({ id: 'con-1', role: 'consultant' });
    const superAdmin = makeUser({ id: 'sa-1', role: 'super_admin' });
    const assignedIds = new Set(['stu-1']);

    const authorizedTicket = makeTicket({ student_id: 'stu-1', assigned_to_id: 'con-1' });
    const unassignedTicket = makeTicket({ student_id: 'stu-2', assigned_to_id: 'con-2' });

    expect(canActorAccessTicket(consultant, authorizedTicket, assignedIds)).toBe(true);
    expect(canActorAccessTicket(consultant, unassignedTicket, assignedIds)).toBe(false);
    expect(canActorAccessTicket(superAdmin, unassignedTicket, assignedIds)).toBe(true);
  });

  it('computes dynamic summary counts and unread state accurately', () => {
    const tickets: StudentDoubt[] = [
      makeTicket({ id: '1', status: 'Open', priority: 'Urgent' }),
      makeTicket({ id: '2', status: 'In Progress', priority: 'High', consultant_read_at: '2026-12-16T09:00:00Z' }),
      makeTicket({ id: '3', status: 'Waiting for Student', priority: 'Low', consultant_read_at: '2026-12-16T09:00:00Z' }),
      makeTicket({ id: '4', status: 'Resolved', priority: 'Medium' }),
      makeTicket({ id: '5', status: 'Closed', priority: 'Low' }),
      makeTicket({ id: '6', status: 'Reopened', priority: 'Urgent' }),
    ];

    const summary = computeTicketSummary(tickets);
    expect(summary.total).toBe(6);
    expect(summary.open).toBe(2); // Open + Reopened
    expect(summary.in_progress).toBe(1);
    expect(summary.waiting_for_student).toBe(1);
    expect(summary.resolved).toBe(1);
    expect(summary.closed).toBe(1);
    expect(summary.urgent).toBe(2);
    expect(summary.unread).toBe(2); // Open & Reopened without consultant_read_at
  });

  it('marks ticket unread when student sends a newer message after consultant_read_at', () => {
    const ticket = makeTicket({
      status: 'In Progress',
      consultant_read_at: '2026-12-16T08:30:00Z',
      updated_at: '2026-12-16T09:00:00Z',
      messages: [
        {
          id: 'm1',
          doubt_id: 'tkt-1',
          sender_id: 'stu-1',
          sender_name: 'Student A',
          sender_role: 'student',
          message: 'Follow-up screenshot attached',
          created_at: '2026-12-16T09:00:00Z',
        },
      ],
    });
    expect(isTicketUnreadForConsultant(ticket)).toBe(true);
  });

  it('extracts module label cleanly from module_name or sap_tcode', () => {
    expect(extractModuleLabel({ module_name: 'SAP FICO', sap_tcode: 'SAP FICO (FB50)' })).toBe('SAP FICO');
    expect(extractModuleLabel({ sap_tcode: 'SAP MM (MIRO)' })).toBe('SAP MM');
    expect(extractModuleLabel({ sap_tcode: 'FB50' })).toBe('FB50');
    expect(extractModuleLabel({})).toBe('General');
  });
});

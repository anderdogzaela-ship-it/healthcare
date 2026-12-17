-- Avoid linking a booking or note to a patient from another clinic.
alter table public.patients add unique (clinic_id, id);
alter table public.appointments add foreign key (clinic_id, patient_id)
  references public.patients(clinic_id, id);
alter table public.patient_notes add foreign key (clinic_id, patient_id)
  references public.patients(clinic_id, id);

create policy "staff queue reminders for their appointments" on public.reminder_jobs
  for insert to healthai_request with check (
    user_id is null and status in ('pending', 'skipped') and exists (
      select 1 from public.appointments a
      where a.id = reminder_jobs.appointment_id
        and a.patient_id = reminder_jobs.patient_id
        and public.is_clinic_member(a.clinic_id)
    )
  );

-- Server actions use the Better Auth API directly, outside its HTTP rate limiter.
create table public.auth_attempts (
  key_hash text primary key,
  started_at timestamptz not null default now(),
  attempts integer not null default 1
);
revoke all on public.auth_attempts from public, healthai_request;

-- Metadata only. Retain the recorded rules and balances of historical matches.
comment on column public.matches.economy_version is
  'Rules used when the pool opened. Interpret historical payouts using their recorded version. Version 7 supports 2 to 40 collected entries.';
comment on column public.matches.stakers is
  'Number of collected entries, including entries returned on refund. In version 7 the collected count sets the match clock and prize bracket.';
comment on column public.matches.winner_weights is
  'In version 7 these are percentages of the gross pot in rank order. Payout places open at 2, 4, 7, 10, 14, 19 and 25 players. Together they allocate 90% on settlement.';
comment on column public.matches.state is
  'Only settled matches count towards settled volume and prizes. A version 7 match with no score and no kills for anyone is refunded in full without a fee.';
comment on column public.results.payout is
  'Gross amount received by this place, including the entry amount for a prize winner. Subtract the entry to measure net gain.';
comment on column public.results.skulls is
  'Leaderboard points for this result. In version 7 the award depends on rank, entry tier and collected player count. Separate from match score and payout.';
comment on column public.referral_points_ledger.points is
  'Referral points for an eligible direct invitee finishing in the top seven. Version 7 awards 20 for pools with at least 25 collected players and 5 for Free Play. Smaller pools earn none.';

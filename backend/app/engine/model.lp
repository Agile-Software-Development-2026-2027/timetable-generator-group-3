% KAN-15/KAN-16 — ASP timetable: dynamic facts are supplied by facts.py.
% strict schedules all courses; partial schedules complete courses only.
scheduled(C) :- course(C,_), mode(strict).
{ scheduled(C) } :- course(C,_), mode(partial).

% Room eligibility: hard constraints on capacity, lab, projector and computer
% requirements.
invalid_room(C,R) :- students(C,N), room(R,Capacity), N > Capacity.
invalid_room(C,R) :- requires_lab(C), room(R,_), not is_lab(R).
invalid_room(C,R) :- requires_projector(C), room(R,_), not has_projector(R).
invalid_room(C,R) :- requires_computers(C), room(R,_), not has_computers(R).
eligible(C,R) :- course(C,_), room(R,_), not invalid_room(C,R).

% KAN-52/KAN-78: part(C,B,N) says course C has N weekly sessions of B
% consecutive blocks; a course may mix lengths (e.g. one 3-block and one
% 2-block session). fits(B,D,S) says a B-block session can start at (D,S)
% without running past the end of the day or across a gap such as the lunch
% break. Older facts with one length per course, sessions(C,N), duration(C,B)
% and start_ok(C,D,S), are still accepted.
part(C,B,N) :- sessions(C,N), duration(C,B).
start_at(C,B,D,S) :- part(C,B,_), fits(B,D,S).
start_at(C,B,D,S) :- duration(C,B), start_ok(C,D,S).

% placed(C,B,R,D,S): a B-block session of course C in room R, starting at (D,S).
% Every selected course receives exactly N sessions of each length B.
N { placed(C,B,R,D,S) : eligible(C,R), start_at(C,B,D,S) } N :-
    part(C,B,N), scheduled(C).

% assign(C,R,D,S) is the START slot of a session, whatever its length.
assign(C,R,D,S) :- placed(C,_,R,D,S).

% A session occupies its room for every block from S to S+B-1.
occupies(C,R,D,S..S+B-1) :- placed(C,B,R,D,S).

% Two sessions of the same course never overlap, in the same or another room.
% Include every potentially occupied block, including legacy start facts.
placement_block(D,S..S+B-1) :- start_at(C,B,D,S).

% Count distinct placements covering each block instead of comparing pairs.
:- course(C,_), placement_block(D,S),
   2 { placed(C,B,R,D,Start) :
       start_at(C,B,D,Start), eligible(C,R),
       Start <= S, S < Start+B }.

% All hard constraints below are written on occupies/4, so they hold for
% every block of a session, not only for its start.

% A room and a student group each have at most one session per block.
% Project occupancy once for shared student and teacher constraints.
course_occupied(C,D,S) :- occupies(C,_,D,S).

:- room(R,_), placement_block(D,S),
   2 { occupies(C,R,D,S) : course(C,_) }.

:- group(_,G), placement_block(D,S),
   2 { course_occupied(C,D,S) : group(C,G) }.

% KAN-80: strengthen propagation for densely occupied student groups.
% Count only newly scheduled course blocks, excluding external busy slots.
% Strict mode requires every course to receive its complete block count.
kan80_group_required_blocks(G,N) :-
    mode(strict), group(_,G),
    N = #sum { B*K,C,B : group(C,G), part(C,B,K) }.

kan80_group_scheduled_blocks(G,D,S) :-
    mode(strict), course_occupied(C,D,S), group(C,G).

:- mode(strict), kan80_group_required_blocks(G,N),
   #count { D,S : kan80_group_scheduled_blocks(G,D,S) } != N.

% KAN-53: leave enough travel time when a student group changes rooms.
% Slots are consecutive integers within each day. Same-room transitions
% do not require a buffer. This also covers two sessions of the same course.
% Project course occupancy onto student groups before checking transitions.
group_room_occupied(G,R,D,S) :-
    occupies(C,R,D,S), group(C,G).

:- group_room_occupied(G,R1,D,S1),
   group_room_occupied(G,R2,D,S2),
   R1 != R2, buffer_slots(B),
   S1 < S2, S2 - S1 <= B.

% Teachers may teach multiple courses but never simultaneously.
:- teaches(T,_), placement_block(D,S),
   2 { course_occupied(C,D,S) : teaches(T,C) }.

% Existing sessions outside the replacement scope are fixed reservations.
:- occupies(C,R,D,S), busy_room(R,D,S).
:- occupies(C,_,D,S), teaches(T,C), busy_teacher(T,D,S).
:- occupies(C,_,D,S), group(C,G), busy_group(G,D,S).

% KAN-72: teacher workload constraints.
% Count actual teaching blocks, including fixed external commitments.
% Unavailable slots are not teaching blocks.

workload_teacher(T) :- max_daily_slots(T,_).
workload_teacher(T) :- max_teaching_days(T,_).
workload_teacher(T) :- max_consecutive_slots(T,_).

new_teaching(T,D,S) :-
    workload_teacher(T), teaches(T,C), occupies(C,_,D,S).

teaching_block(T,D,S) :- new_teaching(T,D,S).
teaching_block(T,D,S) :- external_teaching(T,D,S), workload_teacher(T).

% Maximum daily teaching hours.
% Existing violations are tolerated only when not made worse.

external_daily(T,D,E) :-
    max_daily_slots(T,_), slot(D,_),
    E = #count { S : external_teaching(T,D,S) }.

daily_limit(T,D,L) :-
    max_daily_slots(T,M), external_daily(T,D,E), E <= M, L = M.

daily_limit(T,D,L) :-
    max_daily_slots(T,M), external_daily(T,D,E), E > M, L = E.

:- daily_limit(T,D,L),
   #count { S : teaching_block(T,D,S) } > L.

% Maximum distinct teaching days per week.

teaching_day(T,D) :- teaching_block(T,D,_).
external_day(T,D) :- external_teaching(T,D,_).

external_days(T,E) :-
    max_teaching_days(T,_),
    E = #count { D : external_day(T,D) }.

weekly_day_limit(T,L) :-
    max_teaching_days(T,M), external_days(T,E), E <= M, L = M.

weekly_day_limit(T,L) :-
    max_teaching_days(T,M), external_days(T,E), E > M, L = E.

:- weekly_day_limit(T,L),
   #count { D : teaching_day(T,D) } > L.

% Maximum consecutive teaching hours.
% Follow actual grid adjacency, so lunch breaks interrupt a teaching run.
% Track whether a consecutive run contains any newly scheduled teaching.

teaching_run(T,D,S,1) :-
    max_consecutive_slots(T,_), teaching_block(T,D,S).

teaching_run(T,D,S2,N+1) :-
    teaching_run(T,D,S1,N), next_slot(D,S1,S2),
    teaching_block(T,D,S2).

new_teaching_run(T,D,S,1) :-
    max_consecutive_slots(T,_), new_teaching(T,D,S).

new_teaching_run(T,D,S2,N+1) :-
    new_teaching_run(T,D,S1,N), next_slot(D,S1,S2),
    teaching_block(T,D,S2).

new_teaching_run(T,D,S2,N+1) :-
    teaching_run(T,D,S1,N), next_slot(D,S1,S2),
    new_teaching(T,D,S2).

% A pre-existing external-only violation does not invalidate the solution,
% but a new assignment must not create or extend an excessive teaching run.

:- max_consecutive_slots(T,M), new_teaching_run(T,_,_,N), N > M.

% Soft priorities, highest first:
%   @4 scheduling completeness (partial mode)
%   @3 spread a course's sessions over different days (KAN-55)
%   @2 student gaps (KAN-41), teacher preferred slots (KAN-57)
%      and preferred part of day (KAN-72)
%   @1 room fit (KAN-16), edge slots (KAN-56), room consistency (KAN-64)

% KAN-55 soft preference: spread a course's sessions over different days.
% same_day(C,D,S) is a session of C starting at S that is not the first one of
% C on day D, so a day with k sessions of C costs k-1. This makes 2+1+1 better
% than 3+1 when the sessions cannot all go on different days. It never blocks
% a solution: it only ranks the valid ones. starts/3 drops the room first, so
% the rule pairs start slots (slots^2 per course and day) instead of every
% room and slot combination (rooms^2 x slots^2).
starts(C,D,S) :- assign(C,_,D,S).
same_day(C,D,S2) :- starts(C,D,S1), starts(C,D,S2), S1 < S2.
#minimize { 1@3,C,D,S : same_day(C,D,S) }.

% KAN-16 soft preference: prefer the smallest eligible room that still fits the group.
% For each assignment, penalise by the room's capacity minus the number of enrolled
% students.  Priority @1 is the lowest, so the solver always prefers to schedule
% more courses, spread them and honour teacher preferences before tightening room fit.
wasted_seats(C,R,W) :- assign(C,R,_,_), students(C,N), room(R,Cap), W = Cap - N.
#minimize { W@1,C,R : wasted_seats(C,R,W) }.

% KAN-64 soft preference: use one room per course per week.
% Count additional distinct rooms, not individual room transitions.
% Alternative rooms remain available when required.
uses(C,R) :- assign(C,R,_,_).
extra_rooms(C,N-1) :- course(C,_), N = #count { R : uses(C,R) }, N > 1.
#minimize { K@1,room_consistency,C : extra_rooms(C,K) }.

% KAN-56 soft preference: avoid the first and last blocks of each day.
% Daily minimum and maximum slots exclude internal gaps such as lunch.
% Count every occupied edge block, including multi-block sessions.
% Priority @1 keeps this preference below higher-priority objectives.
first_slot(D,S) :- slot(D,S), S = #min { X : slot(D,X) }.
last_slot(D,S) :- slot(D,S), S = #max { X : slot(D,X) }.

edge(D,S) :- first_slot(D,S).
edge(D,S) :- last_slot(D,S).

#minimize { 1@1,edge_slot,C,D,S : occupies(C,_,D,S), edge(D,S) }.

% KAN-57 soft preference: use the blocks teachers marked as preferred.
% Written on occupies/4 (KAN-52) so every block of a session counts.
% Priority @2 sits below spreading sessions (@3) and above room fit (@1).
#maximize { 1@2,C,D,S : occupies(C,_,D,S), teaches(T,C), prefers_slot(T,D,S) }.

% KAN-72 soft preference: reward teaching in the preferred part of day.
% A distinct tuple tag keeps this reward separate from KAN-57.
#maximize {
    1@2,workload_part,T,C,D,S :
        occupies(C,_,D,S), teaches(T,C), prefers_part_slot(T,D,S)
}.

% Maximize fully scheduled hours when the strict model is infeasible.
% Priority @4 ensures scheduling completeness dominates every preference:
% spreading sessions or a teacher preference never makes the solver drop a course.
#maximize { H@4,C : scheduled(C), course(C,H), mode(partial) }.

% KAN-41: minimise idle slots between a group's first
% and last occupied blocks on the same day.
% Use occupies/4 so multi-block sessions count correctly.

group_occupied(G,D,S) :-
    group(C,G), occupies(C,_,D,S).

group_occupied(G,D,S) :-
    busy_group(G,D,S), group(_,G).

occupied_before(G,D,S) :-
    group_occupied(G,D,S1), slot(D,S), S1 < S.

occupied_after(G,D,S) :-
    group_occupied(G,D,S2), slot(D,S), S < S2.

student_gap(G,D,S) :-
    occupied_before(G,D,S),
    occupied_after(G,D,S),
    not group_occupied(G,D,S).

% Each distinct idle slot contributes one penalty.
% The tuple tag prevents collisions with other objectives.
#minimize { 1@2,student_gap,G,D,S : student_gap(G,D,S) }.

#show placed/5.
#show scheduled/1.
#show student_gap/3.
#show same_day/3.

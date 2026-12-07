% KAN-15/KAN-16 — ASP timetable with 120/180-minute meetings.

% Strict schedules all courses; partial schedules complete courses only.
scheduled(C) :- course(C,_), mode(strict).
{ scheduled(C) } :- course(C,_), mode(partial).

% A meeting can start only if all its consecutive slots exist.
valid_start(C,I,D,S) :-
    meeting(C,I,L),
    slot(D,S),
    slot(D,S+L-1).

% Room eligibility.
invalid_room(C,R) :- students(C,N), room(R,Capacity), N > Capacity.
invalid_room(C,R) :- requires_lab(C), room(R,_), not is_lab(R).
invalid_room(C,R) :- requires_computers(C), room(R,_), not has_computers(R).
invalid_room(C,R) :- requires_projector(C), room(R,_), not has_projector(R).
invalid_room(C,R) :- requires_computers(C), room(R,_), not has_computers(R).
eligible(C,R) :- course(C,_), room(R,_), not invalid_room(C,R).

% Exactly one assignment for each meeting of every scheduled course.
1 { assign(C,I,R,D,S) :
    eligible(C,R), valid_start(C,I,D,S) } 1 :-
    meeting(C,I,_), scheduled(C).

% Expand each meeting into all occupied hourly slots.
occupied(C,I,R,D,T) :-
    assign(C,I,R,D,S),
    meeting(C,I,L),
    T = S..S+L-1.

% Identify pairs of distinct meetings.
different(C1,I1,C2,I2) :-
    meeting(C1,I1,_),
    meeting(C2,I2,_),
    C1 < C2.

different(C,I1,C,I2) :-
    meeting(C,I1,_),
    meeting(C,I2,_),
    I1 < I2.

% A room cannot host two different meetings simultaneously.
:- occupied(C1,I1,R,D,T),
   occupied(C2,I2,R,D,T),
   different(C1,I1,C2,I2).

% A student group cannot attend two meetings simultaneously.
:- occupied(C1,I1,_,D,T),
   occupied(C2,I2,_,D,T),
   different(C1,I1,C2,I2),
   group(C1,G),
   group(C2,G).

% Teachers cannot teach two different courses simultaneously.
:- occupied(C1,I1,_,D,T),
   occupied(C2,I2,_,D,T),
   C1 < C2,
   teaches(Teacher,C1),
   teaches(Teacher,C2).

% Existing sessions outside the replacement scope are fixed reservations.
:- occupied(C,I,R,D,T), busy_room(R,D,T).
:- occupied(C,I,_,D,T), teaches(Teacher,C), busy_teacher(Teacher,D,T).
:- occupied(C,I,_,D,T), group(C,G), busy_group(G,D,T).

% KAN-53: travel buffer between different meetings in different rooms.
% First meeting ends before the second starts.
:- assign(C1,I1,R1,D,S1),
   meeting(C1,I1,L1),
   assign(C2,I2,R2,D,S2),
   different(C1,I1,C2,I2),
   group(C1,G),
   group(C2,G),
   R1 != R2,
   E1 = S1+L1-1,
   E1 < S2,
   buffer_slots(B),
   S2-E1 <= B.

% Second meeting ends before the first starts.
:- assign(C1,I1,R1,D,S1),
   meeting(C1,I1,L1),
   assign(C2,I2,R2,D,S2),
   meeting(C2,I2,L2),
   different(C1,I1,C2,I2),
   group(C1,G),
   group(C2,G),
   R1 != R2,
   E2 = S2+L2-1,
   E2 < S1,
   buffer_slots(B),
   S1-E2 <= B.


% Soft preference: reward meetings placed entirely within preferred slots.
meeting_preferred(C,I) :-
    assign(C,I,_,D,S),
    meeting(C,I,L),
    teaches(Teacher,C),
    L = #count {
        T : T = S..S+L-1,
            prefers_slot(Teacher,D,T)
    }.

:~ assign(C,I,_,D,S),
   meeting(C,I,L),
   not meeting_preferred(C,I).
   [1@1,C,I]

#show assign/5.
#show scheduled/1.
#show student_gap/3.
#show same_day/3.

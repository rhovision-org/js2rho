"Integers of any size, fractions, decimals and floats"
| check |
check := OrderedCollection new.
check add: 3 + 4 * 2; add: 7 // -2; add: 7 \\ -2; add: (7 quo: -2); add: 100 factorial printString size.
check add: 1 / 3 + (1 / 6); add: (3 / 4) rounded; add: 3.75 truncated; add: 0.1 + 0.2; add: 1.0 / 3.
check add: 3.14s2 * 2; add: 1.0e-5; add: 16r1F; add: (255 printStringBase: 16); add: 2 sqrt; add: (12 gcd: 18).
check asArray printString

identification division.
program-id. ORDERPROC.

data division.
working-storage section.
01 ws-input pic x(160).
01 ws-record-type pic x(12).
01 ws-id-text pic x(24).
01 ws-quantity-text pic x(24).
01 ws-stock-text pic x(24).
01 ws-price-text pic x(24).
01 ws-extra-text pic x(24).
01 ws-id-value pic s9(18)v9(18).
01 ws-quantity-value pic s9(18)v9(18).
01 ws-stock-value pic s9(18)v9(18).
01 ws-price-value pic s9(18)v9(18).
01 ws-extra-value pic s9(18)v9(18).
01 ws-product-id pic 9(4).
01 ws-quantity pic 999.
01 ws-current-stock pic 999.
01 ws-price pic 9(9)v99.
01 ws-item-subtotal pic 9(12)v99.
01 ws-order-quantities.
   05 ws-order-quantity pic 999 occurs 10000 times value zero.
01 ws-product-stocks.
   05 ws-product-stock pic 999 occurs 10000 times value zero.
01 ws-product-prices.
   05 ws-product-price pic 9(9)v99 occurs 10000 times value zero.
01 ws-stock-seen.
   05 ws-stock-flag pic 9 occurs 10000 times value zero.
01 ws-item-count pic 999 value zero.
01 ws-discount-bps pic 9(5) value zero.
01 ws-fixed-discount-cents pic 9(15) value zero.
01 ws-shipping-cents pic 9(9) value zero.
01 ws-shipping-discount-cents pic 9(15) value zero.
01 ws-net-shipping-cents pic 9(15) value zero.
01 ws-free-shipping-flag pic 9 value zero.
01 ws-shipping-threshold-cents pic 9(15) value 99900.
01 ws-meta-seen pic 9 value zero.
01 ws-subtotal-cents pic 9(15) value zero.
01 ws-discount-cents pic 9(15) value zero.
01 ws-total-cents pic 9(15) value zero.
01 ws-row-index pic 9(5).
01 ws-id-output pic 9(4).
01 ws-quantity-output pic 999.
01 ws-stock-output pic 999.
01 ws-subtotal-output pic 9(12).99.
01 ws-total-output pic 9(12).99.
01 ws-discount-value pic 9(12)v99.
01 ws-shipping-value pic 9(12)v99.
01 ws-shipping-discount-value pic 9(12)v99.
01 ws-shipping-fee-value pic 9(12)v99.
01 ws-discount-output pic 9(12).99.
01 ws-shipping-output pic 9(12).99.
01 ws-shipping-discount-output pic 9(12).99.
01 ws-shipping-fee-output pic 9(12).99.
01 ws-final-output pic 9(12).99.

procedure division.
    perform until 1 = 2
        move spaces to ws-input
        accept ws-input
        move function trim(ws-input) to ws-input

        if ws-input = "END"
            exit perform
        end-if

        move spaces to ws-record-type ws-id-text ws-quantity-text
            ws-stock-text ws-price-text ws-extra-text

        if ws-input(1:5) = "META|"
            unstring ws-input delimited by "|"
                into ws-record-type ws-id-text ws-quantity-text
                    ws-stock-text ws-price-text ws-extra-text
            end-unstring
            if ws-meta-seen = 1
                display "ERROR|Invalid order adjustments"
                move 1 to return-code
                stop run
            end-if
            move 1 to ws-meta-seen
            if ws-stock-text = spaces and ws-price-text = spaces
                and ws-extra-text = spaces
                if function test-numval(
                    function trim(ws-id-text)) not = 0
                    or function test-numval(
                        function trim(ws-quantity-text)) not = 0
                    display "ERROR|Invalid order adjustments"
                    move 1 to return-code
                    stop run
                end-if
                compute ws-id-value =
                    function numval(function trim(ws-id-text))
                compute ws-quantity-value =
                    function numval(function trim(ws-quantity-text))
                if ws-id-value < 0 or ws-id-value > 10000
                    or ws-id-value not =
                        function integer(ws-id-value)
                    or ws-quantity-value < 0
                    or ws-quantity-value > 999999999
                    or ws-quantity-value not =
                        function integer(ws-quantity-value)
                    display "ERROR|Invalid order adjustments"
                    move 1 to return-code
                    stop run
                end-if
                move ws-id-value to ws-discount-bps
                move ws-quantity-value to ws-shipping-cents
            else
                if function test-numval(
                    function trim(ws-id-text)) not = 0
                    or function test-numval(
                        function trim(ws-quantity-text)) not = 0
                    or function test-numval(
                        function trim(ws-stock-text)) not = 0
                    or function test-numval(
                        function trim(ws-price-text)) not = 0
                    or function test-numval(
                        function trim(ws-extra-text)) not = 0
                    display "ERROR|Invalid order adjustments"
                    move 1 to return-code
                    stop run
                end-if
                compute ws-id-value =
                    function numval(function trim(ws-id-text))
                compute ws-quantity-value =
                    function numval(function trim(ws-quantity-text))
                compute ws-stock-value =
                    function numval(function trim(ws-stock-text))
                compute ws-price-value =
                    function numval(function trim(ws-price-text))
                compute ws-extra-value =
                    function numval(function trim(ws-extra-text))
                if ws-id-value < 0 or ws-id-value > 10000
                    or ws-id-value not =
                        function integer(ws-id-value)
                    or ws-quantity-value < 0
                    or ws-quantity-value > 999999999
                    or ws-quantity-value not =
                        function integer(ws-quantity-value)
                    or ws-stock-value < 0
                    or ws-stock-value > 999999999
                    or ws-stock-value not =
                        function integer(ws-stock-value)
                    or ws-price-value < 0 or ws-price-value > 1
                    or ws-price-value not =
                        function integer(ws-price-value)
                    or ws-extra-value < 0
                    or ws-extra-value > 999999999
                    or ws-extra-value not =
                        function integer(ws-extra-value)
                    display "ERROR|Invalid order adjustments"
                    move 1 to return-code
                    stop run
                end-if
                move ws-id-value to ws-discount-bps
                move ws-quantity-value to ws-fixed-discount-cents
                move ws-stock-value to ws-shipping-cents
                move ws-price-value to ws-free-shipping-flag
                move ws-extra-value to ws-shipping-threshold-cents
            end-if
            if ws-discount-bps > 10000
                or (ws-discount-bps > 0
                    and ws-fixed-discount-cents > 0)
                display "ERROR|Invalid or stacked discounts"
                move 1 to return-code
                stop run
            end-if
        else
            if ws-input(1:5) = "ITEM|"
                unstring ws-input delimited by "|"
                    into ws-record-type ws-id-text
                        ws-quantity-text ws-stock-text ws-price-text
                end-unstring
                if ws-record-type not = "ITEM"
                    or ws-id-text = spaces
                    or ws-quantity-text = spaces
                    or ws-stock-text = spaces
                    or ws-price-text = spaces
                    or function test-numval(
                        function trim(ws-id-text)) not = 0
                    or function test-numval(
                        function trim(ws-quantity-text)) not = 0
                    or function test-numval(
                        function trim(ws-stock-text)) not = 0
                    or function test-numval(
                        function trim(ws-price-text)) not = 0
                    display "ERROR|Invalid order item"
                    move 1 to return-code
                    stop run
                end-if
                compute ws-id-value =
                    function numval(function trim(ws-id-text))
                compute ws-quantity-value =
                    function numval(function trim(ws-quantity-text))
                compute ws-stock-value =
                    function numval(function trim(ws-stock-text))
                compute ws-price-value =
                    function numval(function trim(ws-price-text))
                if ws-id-value < 1 or ws-id-value > 9999
                    or ws-id-value not = function integer(ws-id-value)
                    or ws-quantity-value < 1
                    or ws-quantity-value > 999
                    or ws-quantity-value not =
                        function integer(ws-quantity-value)
                    or ws-stock-value < 0 or ws-stock-value > 999
                    or ws-stock-value not = function integer(ws-stock-value)
                    or ws-price-value < 0 or ws-price-value > 999999999
                    or ws-price-value not =
                        function integer(ws-price-value)
                    display "ERROR|Invalid order item"
                    move 1 to return-code
                    stop run
                end-if
                move ws-id-value to ws-product-id
                move ws-stock-value to ws-current-stock
                compute ws-price = ws-price-value / 100
            else
                perform legacy-item
            end-if

            if ws-stock-flag(ws-product-id) = 0
                move ws-current-stock
                    to ws-product-stock(ws-product-id)
                move ws-price to ws-product-price(ws-product-id)
                move 1 to ws-stock-flag(ws-product-id)
            else
                if ws-product-stock(ws-product-id) not =
                    ws-current-stock
                    or ws-product-price(ws-product-id) not = ws-price
                    display "ERROR|Inconsistent stock or price data"
                    move 1 to return-code
                    stop run
                end-if
            end-if

            if ws-order-quantity(ws-product-id) + ws-quantity-value
                > ws-product-stock(ws-product-id)
                display "ERROR|Insufficient stock"
                move 1 to return-code
                stop run
            end-if

            move ws-quantity-value to ws-quantity
            add ws-quantity to ws-order-quantity(ws-product-id)
            compute ws-item-subtotal =
                ws-product-price(ws-product-id) * ws-quantity
            compute ws-subtotal-cents =
                ws-subtotal-cents + (ws-item-subtotal * 100)
            add 1 to ws-item-count
            move ws-product-id to ws-id-output
            move ws-quantity to ws-quantity-output
            move ws-item-subtotal to ws-subtotal-output
            display "ITEM|" ws-id-output "|"
                ws-quantity-output "|" ws-subtotal-output
        end-if
    end-perform

    if ws-item-count = 0
        display "ERROR|Select at least one item"
        move 1 to return-code
        stop run
    end-if

    compute ws-discount-cents rounded =
        ws-subtotal-cents * ws-discount-bps / 10000
    if ws-fixed-discount-cents > 0
        if ws-fixed-discount-cents >= ws-subtotal-cents
            move ws-subtotal-cents to ws-discount-cents
        else
            add ws-fixed-discount-cents to ws-discount-cents
        end-if
    end-if
    if ws-free-shipping-flag = 1
        or (ws-shipping-threshold-cents > 0
            and ws-subtotal-cents >= ws-shipping-threshold-cents)
        move ws-shipping-cents to ws-shipping-discount-cents
    end-if
    compute ws-net-shipping-cents =
        ws-shipping-cents - ws-shipping-discount-cents
    compute ws-total-cents =
        ws-subtotal-cents - ws-discount-cents
            + ws-net-shipping-cents
    compute ws-discount-value = ws-discount-cents / 100
    compute ws-shipping-value = ws-net-shipping-cents / 100
    compute ws-shipping-discount-value =
        ws-shipping-discount-cents / 100
    compute ws-shipping-fee-value = ws-shipping-cents / 100
    compute ws-total-output = ws-subtotal-cents / 100
    move ws-total-output to ws-subtotal-output
    display "SUBTOTAL|" ws-subtotal-output
    move ws-discount-value to ws-discount-output
    display "DISCOUNT|" ws-discount-output
    move ws-shipping-value to ws-shipping-output
    display "SHIPPING|" ws-shipping-output
    move ws-shipping-discount-value to ws-shipping-discount-output
    display "SHIPDISC|" ws-shipping-discount-output
    move ws-shipping-fee-value to ws-shipping-fee-output
    display "SHIPFEE|" ws-shipping-fee-output
    compute ws-total-output = ws-total-cents / 100
    move ws-total-output to ws-final-output
    display "TOTAL|" ws-final-output

    perform varying ws-row-index from 1 by 1
        until ws-row-index > 9999
        if ws-stock-flag(ws-row-index) = 1
            compute ws-stock-output =
                ws-product-stock(ws-row-index)
                - ws-order-quantity(ws-row-index)
            move ws-row-index to ws-id-output
            display "STOCK|" ws-id-output "|" ws-stock-output
        end-if
    end-perform
    move 0 to return-code
    stop run.

legacy-item.
    unstring ws-input delimited by ","
        into ws-id-text ws-quantity-text ws-stock-text ws-price-text
    end-unstring
    if ws-id-text = spaces or ws-quantity-text = spaces
        or ws-stock-text = spaces or ws-price-text not = spaces
        or function test-numval(function trim(ws-id-text)) not = 0
        or function test-numval(function trim(ws-quantity-text)) not = 0
        or function test-numval(function trim(ws-stock-text)) not = 0
        display "ERROR|Invalid order item"
        move 1 to return-code
        stop run
    end-if
    compute ws-id-value =
        function numval(function trim(ws-id-text))
    compute ws-quantity-value =
        function numval(function trim(ws-quantity-text))
    compute ws-stock-value =
        function numval(function trim(ws-stock-text))
    if ws-id-value < 1 or ws-id-value > 15
        or ws-id-value not = function integer(ws-id-value)
        or ws-quantity-value < 0
        or ws-quantity-value > 999
        or ws-quantity-value not = function integer(ws-quantity-value)
        or ws-stock-value < 0 or ws-stock-value > 999
        or ws-stock-value not = function integer(ws-stock-value)
        display "ERROR|Invalid order item"
        move 1 to return-code
        stop run
    end-if
    move ws-id-value to ws-product-id
    move ws-stock-value to ws-current-stock
    evaluate ws-product-id
        when 1 move 250 to ws-price
        when 2 move 299 to ws-price
        when 3 move 350 to ws-price
        when 4 move 450 to ws-price
        when 5 move 499 to ws-price
        when 6 move 399 to ws-price
        when 7 move 299 to ws-price
        when 8 move 250 to ws-price
        when 9 move 299 to ws-price
        when 10 move 399 to ws-price
        when 11 move 450 to ws-price
        when 12 move 750 to ws-price
        when 13 move 499 to ws-price
        when 14 move 450 to ws-price
        when 15 move 550 to ws-price
    end-evaluate.

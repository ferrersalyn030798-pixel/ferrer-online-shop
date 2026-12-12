identification division.
program-id. ORDERPROC.

data division.
working-storage section.
01 ws-input pic x(160).
01 ws-clean-input pic x(160).
01 ws-id-text pic x(24).
01 ws-quantity-text pic x(24).
01 ws-stock-text pic x(24).
01 ws-extra-text pic x(24).
01 ws-id-value pic s9(18)v9(18).
01 ws-quantity-value pic s9(18)v9(18).
01 ws-stock-value pic s9(18)v9(18).
01 ws-product-id pic 99.
01 ws-quantity pic 999.
01 ws-current-stock pic 999.
01 ws-max-stock pic 999.
01 ws-price pic 9(5)v99.
01 ws-item-subtotal pic 9(9)v99.
01 ws-total pic 9(12)v99 value zero.
01 ws-order-quantities.
   05 ws-order-quantity pic 999 occurs 15 times value zero.
01 ws-product-stocks.
   05 ws-product-stock pic 999 occurs 15 times value zero.
01 ws-stock-seen.
   05 ws-stock-flag pic 9 occurs 15 times value zero.
01 ws-item-count pic 999 value zero.
01 ws-row-index pic 99.
01 ws-id-output pic 99.
01 ws-quantity-output pic 999.
01 ws-stock-output pic 999.
01 ws-subtotal-output pic 9(9).99.
01 ws-total-output pic 9(12).99.

procedure division.
    perform until 1 = 2
        move spaces to ws-input
        accept ws-input
        move function trim(ws-input) to ws-clean-input

        if ws-clean-input = "END"
            exit perform
        end-if

        move spaces to ws-id-text ws-quantity-text
            ws-stock-text ws-extra-text
        unstring ws-clean-input
            delimited by ","
            into ws-id-text ws-quantity-text
                ws-stock-text ws-extra-text
        end-unstring

        if ws-id-text = spaces
            or ws-quantity-text = spaces
            or ws-stock-text = spaces
            or ws-extra-text not = spaces
            or function length(function trim(ws-id-text)) > 18
            or function length(function trim(ws-quantity-text)) > 18
            or function length(function trim(ws-stock-text)) > 18
            or function length(function trim(ws-id-text)) > 18
            or function length(function trim(ws-quantity-text)) > 18
            or function length(function trim(ws-stock-text)) > 18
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

        if ws-id-value < 1
            or ws-id-value > 15
            or ws-id-value not = function integer(ws-id-value)
            display "ERROR|Invalid product ID"
            move 1 to return-code
            stop run
        end-if

        if ws-quantity-value < 0
            or ws-quantity-value not =
                function integer(ws-quantity-value)
            display "ERROR|Quantity must be a whole number of zero or more"
            move 1 to return-code
            stop run
        end-if

        move ws-id-value to ws-product-id

        evaluate ws-product-id
            when 1
                move 250 to ws-price
                move 30 to ws-max-stock
            when 2
                move 299 to ws-price
                move 30 to ws-max-stock
            when 3
                move 350 to ws-price
                move 25 to ws-max-stock
            when 4
                move 450 to ws-price
                move 25 to ws-max-stock
            when 5
                move 499 to ws-price
                move 25 to ws-max-stock
            when 6
                move 399 to ws-price
                move 30 to ws-max-stock
            when 7
                move 299 to ws-price
                move 30 to ws-max-stock
            when 8
                move 250 to ws-price
                move 30 to ws-max-stock
            when 9
                move 299 to ws-price
                move 25 to ws-max-stock
            when 10
                move 399 to ws-price
                move 20 to ws-max-stock
            when 11
                move 450 to ws-price
                move 20 to ws-max-stock
            when 12
                move 750 to ws-price
                move 15 to ws-max-stock
            when 13
                move 499 to ws-price
                move 20 to ws-max-stock
            when 14
                move 450 to ws-price
                move 20 to ws-max-stock
            when 15
                move 550 to ws-price
                move 20 to ws-max-stock
        end-evaluate

        if ws-stock-value < 0
            or ws-stock-value > ws-max-stock
            or ws-stock-value not = function integer(ws-stock-value)
            display "ERROR|Invalid stock data"
            move 1 to return-code
            stop run
        end-if

        move ws-stock-value to ws-current-stock
        if ws-stock-flag(ws-product-id) = 0
            move ws-current-stock to ws-product-stock(ws-product-id)
            move 1 to ws-stock-flag(ws-product-id)
        else
            if ws-product-stock(ws-product-id) not = ws-current-stock
                display "ERROR|Inconsistent stock data"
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
        if ws-quantity > 0
            add ws-quantity to ws-order-quantity(ws-product-id)
            compute ws-item-subtotal = ws-price * ws-quantity
            add ws-item-subtotal to ws-total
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

    perform varying ws-row-index from 1 by 1
        until ws-row-index > 15
        if ws-stock-flag(ws-row-index) = 1
            compute ws-stock-output =
                ws-product-stock(ws-row-index)
                - ws-order-quantity(ws-row-index)
            move ws-row-index to ws-id-output
            display "STOCK|" ws-id-output "|" ws-stock-output
        end-if
    end-perform

    move ws-total to ws-total-output
    display "TOTAL|" ws-total-output
    move 0 to return-code
    stop run.

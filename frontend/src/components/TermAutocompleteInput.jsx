import React, { useState, useEffect, useRef } from 'react';
import { getAutocompleteSuggestions } from '../services/dictionaryService';

/**
 * Reusable Autocomplete Input for English vocabulary terms.
 * Offers instant client-side autocomplete from ~10k Oxford/CEFR words
 * and user's custom dictionary in localStorage.
 */
export default function TermAutocompleteInput({
  id,
  value = '',
  onChange,
  onSelectWord,
  onBlur,
  onFocus,
  onEnter,
  placeholder = 'Ví dụ: river, extraordinary...',
  required = false,
  autoFocus = false,
  className = 'form-input',
  style = {},
  disabled = false,
  inputRef: externalRef,
}) {
  const [suggestions, setSuggestions] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const internalRef = useRef(null);
  const inputRef = externalRef || internalRef;
  const containerRef = useRef(null);
  const abortControllerRef = useRef(null);

  // Close dropdown when clicking outside & cleanup in-flight fetch on unmount
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const handleInputChange = async (e) => {
    const val = e.target.value;
    onChange?.(val);

    // Abort previous in-flight request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const ctrl = new AbortController();
    abortControllerRef.current = ctrl;

    const clean = val.trim().toLowerCase();
    if (clean.length >= 2) {
      try {
        const sugs = await getAutocompleteSuggestions(clean, 8, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setSuggestions(sugs || []);
        setIsOpen((sugs || []).length > 0);
        setActiveIndex(-1);
      } catch (err) {
        if (err.name === 'AbortError') return;
        setSuggestions([]);
        setIsOpen(false);
      }
    } else {
      setSuggestions([]);
      setIsOpen(false);
    }
  };

  const handleSelect = (word) => {
    onChange?.(word);
    onSelectWord?.(word);
    setIsOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (e) => {
    if (!isOpen || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter') {
      if (activeIndex >= 0 && activeIndex < suggestions.length) {
        e.preventDefault();
        handleSelect(suggestions[activeIndex]);
      } else {
        e.preventDefault();
        setIsOpen(false);
        onEnter?.();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
    } else if (e.key === 'Tab') {
      if (activeIndex >= 0 && activeIndex < suggestions.length) {
        handleSelect(suggestions[activeIndex]);
      }
      setIsOpen(false);
    }
  };

  const handleInputBlur = (e) => {
    // Delay closing so click on suggestion item registers
    setTimeout(() => {
      setIsOpen(false);
    }, 180);
    onBlur?.(e);
  };

  const handleInputFocus = (e) => {
    onFocus?.(e);
    const clean = value.trim().toLowerCase();
    if (clean.length >= 2 && suggestions.length > 0) {
      setIsOpen(true);
    }
  };

  return (
    <div
      ref={containerRef}
      className="term-autocomplete-wrapper"
      style={{ position: 'relative', width: '100%' }}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        className={className}
        value={value}
        onChange={handleInputChange}
        onKeyDown={handleKeyDown}
        onBlur={handleInputBlur}
        onFocus={handleInputFocus}
        placeholder={placeholder}
        required={required}
        autoFocus={autoFocus}
        disabled={disabled}
        autoComplete="off"
        spellCheck="false"
        style={style}
      />

      {isOpen && suggestions.length > 0 && (
        <ul
          className="term-autocomplete-dropdown"
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            zIndex: 1100,
            background: 'var(--bg-secondary, #1a1d28)',
            border: '1px solid var(--border-color, #2e3856)',
            borderRadius: 8,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
            maxHeight: 220,
            overflowY: 'auto',
            listStyle: 'none',
            margin: 0,
            padding: '4px 0',
          }}
        >
          {suggestions.map((word, idx) => {
            const isActive = idx === activeIndex;
            return (
              <li
                key={word}
                onMouseDown={(e) => {
                  e.preventDefault(); // Prevent input blur before click
                  handleSelect(word);
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                style={{
                  padding: '8px 12px',
                  cursor: 'pointer',
                  fontSize: 13,
                  fontWeight: 600,
                  color: isActive ? '#ffffff' : 'var(--text-primary)',
                  background: isActive ? 'rgba(66, 85, 255, 0.25)' : 'transparent',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  transition: 'background 0.1s ease',
                }}
              >
                <span>{word}</span>
                <span
                  style={{
                    fontSize: 10,
                    color: 'var(--text-secondary)',
                    fontWeight: 400,
                    opacity: 0.7,
                  }}
                >
                  Từ điển
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
